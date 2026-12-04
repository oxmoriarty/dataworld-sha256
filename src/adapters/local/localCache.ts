/**
 * The cached copy of the user's cloud data (design 5.1, 5.3, 5.4). A pull writes through here;
 * cache-through reads store what they fetched here. Everything written is clean
 * (`dirty: false`, `location: 'cache'`). A record with queued operations is never replaced or
 * removed: the caller says which subjects are pending, and the newer local state wins until its
 * operations are pushed.
 */
import type { IDBPDatabase, IDBPTransaction } from 'idb';
import { deepEqual } from '../../core/model/immutable';
import type {
  ProvenanceEvent,
  Scenario,
  StoredLayout,
  StoredReport,
  StoredScenarioResult,
  World,
  WorldSummary,
} from '../../core/model/types';
import type { CachedWorldState, LocalCacheStore } from '../../services/sync/ports';
import { STORE, type LocalMeta, type StoreName } from './schema';

const CLEAN: LocalMeta = { dirty: false, location: 'cache' };
const LAST_SYNCED = 'lastSynced';

type Tx = IDBPTransaction<unknown, StoreName[], 'readwrite'>;
type Rec = Record<string, unknown>;

async function nextSeq(tx: Tx, counter: string): Promise<number> {
  const meta = tx.objectStore(STORE.meta);
  const rec = (await meta.get(`seq:${counter}`)) as { value: number } | undefined;
  const value = (rec?.value ?? 0) + 1;
  await meta.put({ key: `seq:${counter}`, value });
  return value;
}

/** A record is the cloud's if it was confirmed, or the device's if it still is a draft or has queued operations. */
const isClean = (rec: Rec): boolean => rec.location === 'cache' && rec.dirty === false;

/** Fields of a provenance event that never change once it exists (R-17.4: event fields are immutable). */
const EVENT_FIELDS = ['type', 'entityKey', 'schemaVersion', 'canonicalJson', 'salt', 'eventHash'];
/** Fields of an anchor transaction other than its receipt, which only moves from pending to terminal. */
const TX_FIELDS = ['txHash', 'chainId', 'contract', 'submitter', 'submittedAt', 'restored'];

/** Whether a stored record and the cloud's differ in any of the immutable `fields`. */
function differsImmutably(have: Rec, cloud: object, fields: readonly string[]): boolean {
  const theirs = cloud as Rec;
  return fields.some((f) => !deepEqual(have[f], theirs[f]));
}

const WORLD_CHILD_STORES = [
  STORE.entities,
  STORE.relationships,
  STORE.scenarios,
  STORE.scenarioResults,
  STORE.reports,
] as const;

function stripMeta(rec: Rec, extra: readonly string[] = []): Rec {
  const out = { ...rec };
  for (const k of ['dirty', 'location', 'seq', ...extra]) Reflect.deleteProperty(out, k);
  return out;
}

export function createLocalCache(db: IDBPDatabase): LocalCacheStore {
  const transaction = (stores: StoreName[]): Tx => db.transaction(stores, 'readwrite');

  async function removeScenarioRows(tx: Tx, scenarioId: string, worldId: string): Promise<void> {
    const results = (await tx
      .objectStore(STORE.scenarioResults)
      .index('byWorld')
      .getAll(worldId)) as Rec[];
    for (const r of results.filter((x) => x.scenarioId === scenarioId)) {
      const reports = (await tx
        .objectStore(STORE.reports)
        .index('byWorld')
        .getAll(worldId)) as Rec[];
      for (const rep of reports.filter((x) => x.scenarioResultId === r.id)) {
        await tx.objectStore(STORE.reports).delete(rep.id as string);
      }
      await tx.objectStore(STORE.scenarioResults).delete(r.id as string);
    }
    await tx.objectStore(STORE.scenarios).delete(scenarioId);
  }

  /** Whether a result or report of the scenario was saved here and not confirmed yet. */
  async function hasUnsentChildren(
    tx: Tx,
    scenarioId: string,
    worldId: string,
    pending: ReadonlySet<string>,
  ): Promise<boolean> {
    const results = (await tx
      .objectStore(STORE.scenarioResults)
      .index('byWorld')
      .getAll(worldId)) as Rec[];
    const mine = results.filter((r) => r.scenarioId === scenarioId);
    if (mine.some((r) => !isClean(r) || pending.has(`result:${r.id as string}`))) return true;
    const ids = new Set(mine.map((r) => r.id));
    const reports = (await tx.objectStore(STORE.reports).index('byWorld').getAll(worldId)) as Rec[];
    return reports.some(
      (r) =>
        ids.has(r.scenarioResultId) && (!isClean(r) || pending.has(`report:${r.id as string}`)),
    );
  }

  return {
    async worldStates() {
      const tx = db.transaction([STORE.worlds, STORE.entities, STORE.relationships], 'readonly');
      const worlds = (await tx.objectStore(STORE.worlds).getAll()) as Rec[];
      const out: CachedWorldState[] = [];
      for (const w of worlds) {
        const id = w.id as string;
        const [entities, relationships] = await Promise.all([
          tx.objectStore(STORE.entities).index('byWorld').count(id),
          tx.objectStore(STORE.relationships).index('byWorld').count(id),
        ]);
        out.push({
          id,
          revision: w.revision as number,
          location: w.location === 'cache' ? 'cache' : 'draft',
          contentComplete: entities === w.entityCount && relationships === w.relationshipCount,
          ...(typeof w.datasetHash === 'string' ? { datasetHash: w.datasetHash } : {}),
        });
      }
      await tx.done;
      return out;
    },

    async upsertWorldSummary(summary: WorldSummary) {
      const tx = transaction([STORE.worlds, STORE.meta]);
      const store = tx.objectStore(STORE.worlds);
      const current = (await store.get(summary.id)) as Rec | undefined;
      let result: 'created' | 'updated' | 'unchanged' = 'unchanged';
      if (!current) {
        await store.put({ ...summary, seq: await nextSeq(tx, 'worlds'), ...CLEAN });
        result = 'created';
      } else if (isClean(current)) {
        const next: Rec = { ...summary, seq: current.seq, ...CLEAN };
        if (!deepEqual(next, current)) {
          await store.put(next);
          result = 'updated';
        }
      }
      await tx.done;
      return result;
    },

    async putWorldContent(world: World) {
      const tx = transaction([STORE.worlds, STORE.entities, STORE.relationships]);
      let mismatched = 0;
      if ((await tx.objectStore(STORE.worlds).get(world.id)) !== undefined) {
        const entities = tx.objectStore(STORE.entities);
        const relationships = tx.objectStore(STORE.relationships);
        const put = async (
          store: typeof entities | typeof relationships,
          row: { readonly key: string },
          index: number,
        ): Promise<void> => {
          const have = (await store.get([world.id, row.key])) as Rec | undefined;
          if (have === undefined) {
            await store.put({ ...row, worldId: world.id, index, ...CLEAN });
          } else if (!deepEqual(stripMeta(have, ['worldId', 'index']), row)) {
            // Immutable content under the same key: never overwritten, reported (design 5.4).
            mismatched += 1;
          }
        };
        await Promise.all([
          ...world.entities.map((e, index) => put(entities, e, index)),
          ...world.relationships.map((r, index) => put(relationships, r, index)),
        ]);
      }
      await tx.done;
      return mismatched;
    },

    async removeWorld(worldId: string) {
      const tx = transaction([...WORLD_CHILD_STORES, STORE.worlds, STORE.layouts, STORE.events]);
      await tx.objectStore(STORE.worlds).delete(worldId);
      await tx.objectStore(STORE.layouts).delete(worldId);
      for (const name of WORLD_CHILD_STORES) {
        const store = tx.objectStore(name);
        const keys = await store.index('byWorld').getAllKeys(worldId);
        for (const key of keys) await store.delete(key);
      }
      // Events outlive their world (the cloud sets their world to null).
      const events = (await tx.objectStore(STORE.events).index('byWorld').getAll(worldId)) as Rec[];
      for (const e of events) await tx.objectStore(STORE.events).put({ ...e, worldId: null });
      await tx.done;
    },

    async applyScenarios(worldId, scenarios: readonly Scenario[], pending) {
      const tx = transaction([
        STORE.worlds,
        STORE.scenarios,
        STORE.scenarioResults,
        STORE.reports,
        STORE.meta,
      ]);
      let written = 0;
      let removed = 0;
      if ((await tx.objectStore(STORE.worlds).get(worldId)) !== undefined) {
        const store = tx.objectStore(STORE.scenarios);
        const local = (await store.index('byWorld').getAll(worldId)) as Rec[];
        const byId = new Map(local.map((r) => [r.id as string, r]));
        const seen = new Set<string>();
        for (const s of scenarios) {
          seen.add(s.id);
          if (pending.has(`scenario:${s.id}`)) continue;
          const current = byId.get(s.id);
          // A record with local changes is never replaced, whether or not it was in `pending`
          // when the pull started: an edit made during the pull must not be overwritten.
          if (current && !isClean(current)) continue;
          if (current && deepEqual(stripMeta(current), s)) continue;
          const seq = current ? (current.seq as number) : await nextSeq(tx, 'scenarios');
          await store.put({ ...s, seq, ...CLEAN });
          written += 1;
        }
        for (const current of local) {
          const id = current.id as string;
          if (seen.has(id) || !isClean(current) || pending.has(`scenario:${id}`)) continue;
          // Results and reports with changes that were not sent yet are kept, with their scenario:
          // removing them would lose work whose operations are still queued.
          if (await hasUnsentChildren(tx, id, worldId, pending)) continue;
          await removeScenarioRows(tx, id, worldId);
          removed += 1;
        }
      }
      await tx.done;
      return { written, removed };
    },

    async applyLayout(layout: StoredLayout, pending) {
      const tx = transaction([STORE.worlds, STORE.layouts]);
      let changed = false;
      if (
        (await tx.objectStore(STORE.worlds).get(layout.worldId)) !== undefined &&
        !pending.has(`layout:${layout.worldId}`) &&
        layout.revision > 0
      ) {
        const store = tx.objectStore(STORE.layouts);
        const current = (await store.get(layout.worldId)) as Rec | undefined;
        // A layout with local moves is never replaced, even when the move was made after the
        // pull listed the pending operations.
        if (!current || (isClean(current) && !deepEqual(stripMeta(current), layout))) {
          await store.put({ ...layout, ...CLEAN });
          changed = true;
        }
      }
      await tx.done;
      return changed;
    },

    async applyEvents(events: readonly ProvenanceEvent[], failed, pending, removeMissing) {
      const tx = transaction([
        STORE.worlds,
        STORE.events,
        STORE.transactions,
        STORE.verifications,
        STORE.meta,
      ]);
      let written = 0;
      let removed = 0;
      const conflicts = new Set<string>();
      const store = tx.objectStore(STORE.events);
      const txStore = tx.objectStore(STORE.transactions);
      const checkStore = tx.objectStore(STORE.verifications);
      const worlds = new Set((await tx.objectStore(STORE.worlds).getAllKeys()) as string[]);
      const local = (await store.getAll()) as Rec[];
      const byId = new Map(local.map((r) => [r.id as string, r]));
      const seen = new Set<string>(failed);
      for (const event of events) {
        seen.add(event.id);
        // An event of a world this device does not hold is kept without a world link until the
        // world arrives; the cloud row is not changed.
        const worldId = event.worldId !== null && worlds.has(event.worldId) ? event.worldId : null;
        const current = byId.get(event.id);
        if (!current) {
          const fields: Rec = { ...event };
          Reflect.deleteProperty(fields, 'transactions');
          Reflect.deleteProperty(fields, 'verifications');
          await store.put({
            ...fields,
            worldId,
            seq: await nextSeq(tx, 'events'),
            ...CLEAN,
          });
          written += 1;
        } else if (differsImmutably(current, event, EVENT_FIELDS)) {
          // The same id with other content: never overwritten, and reported (design 5.4).
          conflicts.add(event.id);
        } else if (isClean(current) && !pending.has(`event:${event.id}`)) {
          if (current.createdAt !== event.createdAt || current.worldId !== worldId) {
            await store.put({ ...current, createdAt: event.createdAt, worldId });
            written += 1;
          }
        }
        // Transactions and checks are append-only facts: union by id. A receipt moves from
        // pending to terminal and never back.
        for (const t of event.transactions) {
          const have = (await txStore.get(t.id)) as Rec | undefined;
          if (!have) {
            await txStore.put({
              ...t,
              eventId: event.id,
              seq: await nextSeq(tx, 'transactions'),
              ...CLEAN,
            });
            written += 1;
          } else if (
            differsImmutably(have, t, TX_FIELDS) ||
            (have.receipt !== 'pending' && t.receipt !== 'pending' && have.receipt !== t.receipt)
          ) {
            conflicts.add(event.id);
          } else if (
            have.receipt === 'pending' &&
            t.receipt !== 'pending' &&
            !pending.has(`tx:${t.id}`)
          ) {
            await txStore.put({ ...have, ...t, ...CLEAN });
            written += 1;
          }
        }
        for (const c of event.verifications) {
          const haveCheck = (await checkStore.get(c.id)) as Rec | undefined;
          if (haveCheck !== undefined) {
            if (!deepEqual(stripMeta(haveCheck, ['eventId']), c)) conflicts.add(event.id);
          } else {
            await checkStore.put({
              ...c,
              eventId: event.id,
              seq: await nextSeq(tx, 'verifications'),
              ...CLEAN,
            });
            written += 1;
          }
        }
      }
      for (const current of removeMissing ? local : []) {
        const id = current.id as string;
        if (seen.has(id) || !isClean(current) || pending.has(`event:${id}`)) continue;
        await store.delete(id);
        for (const child of [txStore, checkStore]) {
          const keys = await child.index('byEvent').getAllKeys(id);
          for (const k of keys) await child.delete(k);
        }
        removed += 1;
      }
      await tx.done;
      return { written, removed, ...(conflicts.size > 0 ? { conflicts: [...conflicts] } : {}) };
    },

    async putResults(records: readonly StoredScenarioResult[]) {
      const tx = transaction([STORE.scenarios, STORE.scenarioResults]);
      const mismatched: string[] = [];
      for (const r of records) {
        const scenario = (await tx.objectStore(STORE.scenarios).get(r.scenarioId)) as
          Rec | undefined;
        if (scenario?.worldId !== r.worldId) continue;
        const have = (await tx.objectStore(STORE.scenarioResults).get(r.id)) as Rec | undefined;
        if (have === undefined) await tx.objectStore(STORE.scenarioResults).put({ ...r, ...CLEAN });
        else if (!deepEqual(stripMeta(have), r)) mismatched.push(r.id);
      }
      await tx.done;
      return mismatched;
    },

    async putReports(records: readonly StoredReport[]) {
      const tx = transaction([STORE.scenarioResults, STORE.reports]);
      const mismatched: string[] = [];
      for (const r of records) {
        const result = (await tx.objectStore(STORE.scenarioResults).get(r.scenarioResultId)) as
          Rec | undefined;
        if (result?.worldId !== r.worldId) continue;
        const have = (await tx.objectStore(STORE.reports).get(r.id)) as Rec | undefined;
        if (have === undefined) await tx.objectStore(STORE.reports).put({ ...r, ...CLEAN });
        else if (!deepEqual(stripMeta(have), r)) mismatched.push(r.id);
      }
      await tx.done;
      return mismatched;
    },

    async lastSynced() {
      const rec = (await db.get(STORE.meta, LAST_SYNCED)) as { value?: unknown } | undefined;
      return typeof rec?.value === 'number' ? rec.value : null;
    },

    async setLastSynced(at: number) {
      await db.put(STORE.meta, { key: LAST_SYNCED, value: at });
    },
  };
}
