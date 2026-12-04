/**
 * IndexedDB implementations of the repository interfaces for ONE user's database (the owner is
 * bound by `openUserDatabase`). They follow the same rules as the in-memory reference
 * implementation and run the shared contract suite. Every operation is one IndexedDB transaction,
 * so a failed write leaves nothing behind and two tabs cannot interleave a compare-and-set.
 *
 * Records written here are local: `dirty: true`, `location: 'draft'` (design 5.1). Those fields
 * and the ordering counters are stripped on read. Pulling cloud data into the cache (clean
 * records) and the outbox runner come later. Storage failures (quota, a closed database) become an
 * `unavailable` error result. Returned values are deep-frozen copies.
 */
import type { IDBPDatabase, IDBPTransaction } from 'idb';
import {
  computeDatasetHash,
  eventHashMatches,
  hashCanonicalJson,
  type Keccak256,
} from '../../core/events';
import { mergeMoves } from '../../core/layout';
import { deepEqual, frozenCopy } from '../../core/model/immutable';
import type {
  AnchorTx,
  Attributes,
  Entity,
  ProvenanceEvent,
  Relationship,
  Scenario,
  ScenarioChange,
  StoredLayout,
  StoredReport,
  StoredScenarioResult,
  VerificationCheck,
  World,
  WorldSummary,
} from '../../core/model/types';
import {
  validateAnchorTx,
  validateLayoutMoves,
  validateNewProvenanceEvent,
  validateNewScenario,
  validateNewWorld,
  validateReceiptUpdate,
  validateScenarioPatch,
  validateStoredReport,
  validateStoredScenarioResult,
  validateVerificationCheck,
  validateWorldMetadataPatch,
} from '../../core/model/validate';
import {
  conflict,
  err,
  integrity,
  notFound,
  ok,
  unavailable,
  validation,
  type Result,
} from '../../core/result';
import type {
  FailedProvenanceRecord,
  FailedRecord,
  RepositorySet,
} from '../../services/repositories';
import { loadKeccak256 } from '../chain/lazyKeccak';
import {
  UPLOAD_CHUNK_ROWS,
  type NewOperation,
  type WorldHeader,
} from '../../services/sync/operations';
import { dependenciesOf, malformed } from '../../services/sync/registry';
import { enqueueIn, readOutboxIn, type OutboxContext } from './outbox';
import { STORE, type LocalMeta, type StoreName } from './schema';

export interface LocalRepositoryOptions {
  /** Clock for server-assigned `createdAt`. Defaults to `Date.now`. */
  readonly now?: () => number;
  /** Keccak-256 used to check `eventHash` on write. Defaults to the production implementation. */
  readonly keccak256?: Keccak256;
  /**
   * Queue an outbox operation inside the transaction of every write that has to reach the cloud
   * (design 5.2). Without it the repositories only store locally (the shared contract suite, and
   * the memory-only fallback, run that way).
   */
  readonly outbox?: { readonly userId: string; readonly newId?: () => string };
}

type Tx = IDBPTransaction<unknown, string[], 'readwrite'>;

const DRAFT: LocalMeta = { dirty: true, location: 'draft' };

const WORLD_STORES: StoreName[] = [
  STORE.worlds,
  STORE.entities,
  STORE.relationships,
  STORE.layouts,
  STORE.scenarios,
  STORE.scenarioResults,
  STORE.reports,
  STORE.events,
  STORE.meta,
];
const SCENARIO_STORES: StoreName[] = [STORE.worlds, STORE.entities, STORE.scenarios, STORE.meta];
const SCENARIO_DELETE_STORES: StoreName[] = [STORE.scenarios, STORE.scenarioResults, STORE.reports];
const RESULT_STORES: StoreName[] = [STORE.scenarios, STORE.scenarioResults];
const REPORT_STORES: StoreName[] = [STORE.worlds, STORE.scenarioResults, STORE.reports];
const LAYOUT_STORES: StoreName[] = [STORE.worlds, STORE.entities, STORE.layouts];
const EVENT_STORES: StoreName[] = [
  STORE.worlds,
  STORE.events,
  STORE.transactions,
  STORE.verifications,
  STORE.meta,
];

type WorldRecord = WorldSummary & LocalMeta & { readonly seq: number };
type ScenarioRecord = Scenario & LocalMeta & { readonly seq: number };
type EventRecord = Omit<ProvenanceEvent, 'transactions' | 'verifications'> &
  LocalMeta & { readonly seq: number };
type TxRecord = AnchorTx & LocalMeta & { readonly eventId: string; readonly seq: number };
type VerificationRecord = VerificationCheck &
  LocalMeta & { readonly eventId: string; readonly seq: number };
export type ItemRecord<T> = T & LocalMeta & { readonly worldId: string; readonly index: number };
type LayoutRecord = StoredLayout & LocalMeta;
type ResultRecord = StoredScenarioResult & LocalMeta;
type ReportRecord = StoredReport & LocalMeta;

function without<T extends object>(value: T, keys: readonly string[]): T {
  const out = { ...value } as Record<string, unknown>;
  for (const k of keys) Reflect.deleteProperty(out, k);
  return out as T;
}

const META_KEYS = ['dirty', 'location'] as const;
const SEQ_KEYS = ['seq', 'dirty', 'location'] as const;

/** Structured clone drops the null prototype, so attribute maps are rebuilt as data-only maps. */
function dataMap(source: Attributes): Attributes {
  const out = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(source)) {
    Object.defineProperty(out, key, {
      value: source[key],
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out;
}

export function toItem<T extends Entity | Relationship>(rec: ItemRecord<T>): T {
  return {
    ...without(rec, ['worldId', 'index', ...META_KEYS]),
    attributes: dataMap(rec.attributes),
  };
}

async function getOne<T>(tx: Tx, store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return (await tx.objectStore(store).get(key)) as T | undefined;
}

async function getByWorld<T>(tx: Tx, store: StoreName, worldId: string): Promise<T[]> {
  return (await tx.objectStore(store).index('byWorld').getAll(worldId)) as T[];
}

async function nextSeq(tx: Tx, counter: string): Promise<number> {
  const meta = tx.objectStore(STORE.meta);
  const rec = (await meta.get(`seq:${counter}`)) as { value: number } | undefined;
  const value = (rec?.value ?? 0) + 1;
  await meta.put({ key: `seq:${counter}`, value });
  return value;
}

function summarize(rec: WorldRecord): WorldSummary {
  return frozenCopy(without(rec, SEQ_KEYS));
}

async function entityKeys(tx: Tx, worldId: string): Promise<Set<string>> {
  const keys = (await tx
    .objectStore(STORE.entities)
    .index('byWorld')
    .getAllKeys(worldId)) as unknown as [string, string][];
  return new Set(keys.map((k) => k[1]));
}

function unknownEntities(known: ReadonlySet<string>, changes: readonly ScenarioChange[]) {
  return changes.flatMap((c, i) =>
    known.has(c.entityKey)
      ? []
      : [{ field: `changes[${String(i)}].entityKey`, issue: 'unknown_entity' }],
  );
}

function bySeq<T extends { seq: number }>(list: T[]): T[] {
  return list.sort((a, b) => a.seq - b.seq);
}

/** The operations that take a new world to the cloud: create, chunked uploads, complete (design 5.2). */
function worldCreationOperations(
  world: {
    readonly id: string;
    readonly entities: readonly unknown[];
    readonly relationships: readonly unknown[];
  } & Omit<WorldHeader, 'entityCount' | 'relationshipCount' | 'datasetHash'>,
  datasetHash: string,
): NewOperation[] {
  const entityCount = world.entities.length;
  const relationshipCount = world.relationships.length;
  const header: WorldHeader = {
    id: world.id,
    name: world.name,
    ...(world.description === undefined ? {} : { description: world.description }),
    sourceLabel: world.sourceLabel,
    isSynthetic: world.isSynthetic,
    schemaVersion: 1,
    flowTypes: world.flowTypes,
    entityCount,
    relationshipCount,
    datasetHash,
  };
  const operations: NewOperation[] = [
    { kind: 'world.create', worldId: world.id, payload: { world: header } },
  ];
  const chunks = (kind: 'world.upload_entities' | 'world.upload_relationships', total: number) => {
    for (let index = 0; index * UPLOAD_CHUNK_ROWS < total; index++) {
      operations.push({
        kind,
        worldId: world.id,
        payload: {
          worldId: world.id,
          index,
          size: UPLOAD_CHUNK_ROWS,
          count: Math.min(UPLOAD_CHUNK_ROWS, total - index * UPLOAD_CHUNK_ROWS),
        },
      });
    }
  };
  chunks('world.upload_entities', entityCount);
  chunks('world.upload_relationships', relationshipCount);
  operations.push({
    kind: 'world.complete',
    worldId: world.id,
    payload: { worldId: world.id, datasetHash, entityCount, relationshipCount },
  });
  return operations;
}

export function createLocalRepositories(
  db: IDBPDatabase,
  options: LocalRepositoryOptions = {},
): RepositorySet {
  const now = options.now ?? (() => Date.now());
  const injected = options.keccak256;
  const keccak256 = (): Promise<Keccak256> =>
    injected ? Promise.resolve(injected) : loadKeccak256();
  const outboxCtx: OutboxContext | null = options.outbox
    ? {
        userId: options.outbox.userId,
        now,
        newId: options.outbox.newId ?? ((): string => globalThis.crypto.randomUUID()),
      }
    : null;
  /** Queues operations in the transaction of the write that causes them. No-op without an outbox. */
  const enqueue = async (tx: Tx, operations: readonly NewOperation[]): Promise<void> => {
    if (outboxCtx) await enqueueIn(tx, outboxCtx, operations);
  };
  const loadHasher = async (): Promise<Keccak256 | null> => {
    try {
      return await keccak256();
    } catch {
      return null;
    }
  };

  /** One transaction. A thrown error aborts it; a storage failure becomes `unavailable`. */
  async function run<T>(
    stores: StoreName[],
    fn: (tx: Tx) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    let tx: Tx | undefined;
    try {
      tx = db.transaction(outboxCtx ? [...stores, STORE.outbox] : stores, 'readwrite');
      const result = await fn(tx);
      await tx.done;
      return result;
    } catch {
      try {
        tx?.abort();
      } catch {
        // The transaction already finished or aborted.
      }
      return err(unavailable());
    }
  }

  async function readWorld(tx: Tx, rec: WorldRecord): Promise<World> {
    const [entities, relationships] = await Promise.all([
      getByWorld<ItemRecord<Entity>>(tx, STORE.entities, rec.id),
      getByWorld<ItemRecord<Relationship>>(tx, STORE.relationships, rec.id),
    ]);
    const rest: Omit<WorldSummary, 'entityCount' | 'relationshipCount'> = without(summarize(rec), [
      'entityCount',
      'relationshipCount',
    ]);
    return frozenCopy<World>({
      ...rest,
      entities: entities.sort((a, b) => a.index - b.index).map(toItem),
      relationships: relationships.sort((a, b) => a.index - b.index).map(toItem),
    });
  }

  /**
   * Removes the queued operations of a world that is being deleted, so nothing is sent for a world
   * that is going away. Events and cloud backups outlive their world (the cloud sets their world
   * to null), so the queued event and backup operations stay and lose the world. Returns whether the cloud may know the world
   * (a delete has to be sent): false when its creation was never attempted.
   */
  async function dropWorldOperations(tx: Tx, worldId: string): Promise<boolean> {
    if (!outboxCtx) return false;
    const store = tx.objectStore(STORE.outbox);
    const mine = (await readOutboxIn(tx)).filter((o) => o.worldId === worldId);
    const neverSent = mine.some(
      (o) => o.kind === 'world.create' && o.state === 'queued' && o.attempts === 0,
    );
    const inFlight = mine.some((o) => o.state === 'in_progress');
    for (const o of mine) {
      if (o.state === 'in_progress') continue;
      if (o.kind === 'event.insert') {
        const payload = o.payload as { event: Record<string, unknown> };
        await store.put({
          ...o,
          worldId: null,
          payload: { ...payload, event: { ...payload.event, worldId: null } },
        });
      } else if (o.kind === 'backup.reserve') {
        await store.put({
          ...o,
          worldId: null,
          payload: { ...(o.payload as object), worldId: null },
        });
      } else if (o.kind === 'backup.mark_uploaded' || o.kind === 'backup.delete') {
        await store.put({ ...o, worldId: null });
      } else await store.delete(o.seq);
    }
    return !neverSent || inFlight;
  }

  /**
   * Removes the queued operations on `primary` and on the `related` subjects (what is deleted
   * with it), so nothing is sent for a record that is going away. Returns whether the cloud may
   * know the record, which means a delete has to be sent: false when its first operation (the one
   * that creates it) is still queued and was never attempted.
   */
  async function dropOperations(
    tx: Tx,
    primary: string,
    related: ReadonlySet<string> = new Set(),
  ): Promise<boolean> {
    if (!outboxCtx) return false;
    const store = tx.objectStore(STORE.outbox);
    const mine = (await readOutboxIn(tx)).filter((o) => {
      if (malformed(o) !== null) return false;
      const subject = dependenciesOf(o).subject;
      return subject === primary || related.has(subject);
    });
    const creates = (o: (typeof mine)[number]): boolean =>
      o.kind === 'event.insert' ||
      o.kind === 'report.insert' ||
      o.kind === 'result.insert' ||
      (o.kind === 'scenario.upsert' && (o.payload as { mode: string }).mode === 'create');
    const neverSent = mine.some(
      (o) =>
        creates(o) &&
        dependenciesOf(o).subject === primary &&
        o.state === 'queued' &&
        o.attempts === 0,
    );
    const inFlight = mine.some((o) => o.state === 'in_progress');
    for (const o of mine) if (o.state !== 'in_progress') await store.delete(o.seq);
    return !neverSent || inFlight;
  }

  const worlds: RepositorySet['worlds'] = {
    createWorld: async (input) => {
      const v = validateNewWorld(input);
      if (!v.ok) return v;
      const w = v.value;
      // The dataset hash travels with the upload (design 5.2). It is computed before the
      // transaction opens, because a transaction does not survive an await on anything else.
      let datasetHash: string | null = null;
      if (outboxCtx) {
        const hasher = await loadHasher();
        if (!hasher) return err(unavailable());
        const hash = computeDatasetHash(w, hasher);
        if (!hash.ok) return hash;
        if (w.datasetHash !== undefined && w.datasetHash !== hash.value) {
          return err(validation([{ field: 'datasetHash', issue: 'mismatch' }]));
        }
        datasetHash = hash.value;
      }
      return run(WORLD_STORES, async (tx) => {
        if ((await getOne(tx, STORE.worlds, w.id)) !== undefined) {
          return err(conflict('world', 'already_exists'));
        }
        const { entities, relationships, ...rest } = w;
        const rec: WorldRecord = {
          ...rest,
          revision: 1,
          createdAt: now(),
          entityCount: entities.length,
          relationshipCount: relationships.length,
          seq: await nextSeq(tx, 'worlds'),
          ...DRAFT,
        };
        await tx.objectStore(STORE.worlds).put(frozenCopy(rec));
        const entityStore = tx.objectStore(STORE.entities);
        const relStore = tx.objectStore(STORE.relationships);
        await Promise.all([
          ...entities.map((e, index) => entityStore.put({ ...e, worldId: w.id, index, ...DRAFT })),
          ...relationships.map((r, index) =>
            relStore.put({ ...r, worldId: w.id, index, ...DRAFT }),
          ),
        ]);
        if (datasetHash !== null) await enqueue(tx, worldCreationOperations(w, datasetHash));
        return ok(await readWorld(tx, rec));
      });
    },
    getWorld: (id) =>
      run([STORE.worlds, STORE.entities, STORE.relationships], async (tx) => {
        const rec = await getOne<WorldRecord>(tx, STORE.worlds, id);
        return rec ? ok(await readWorld(tx, rec)) : err(notFound('world', id));
      }),
    listWorlds: () =>
      run([STORE.worlds], async (tx) => {
        const all = (await tx.objectStore(STORE.worlds).getAll()) as WorldRecord[];
        return ok(bySeq(all).map(summarize));
      }),
    updateWorldMetadata: (id, patch, expectedRevision) => {
      const v = validateWorldMetadataPatch(patch);
      if (!v.ok) return Promise.resolve(v);
      const p = v.value;
      return run([STORE.worlds], async (tx) => {
        const w = await getOne<WorldRecord>(tx, STORE.worlds, id);
        if (!w) return err(notFound('world', id));
        if (w.revision !== expectedRevision) return err(conflict('world', 'revision_mismatch'));
        const description =
          p.description === undefined ? w.description : (p.description ?? undefined);
        const next: WorldRecord = {
          ...without(w, ['description']),
          ...(description === undefined ? {} : { description }),
          name: p.name ?? w.name,
          flowTypes: p.flowTypes ?? w.flowTypes,
          revision: w.revision + 1,
          ...DRAFT,
        };
        await tx.objectStore(STORE.worlds).put(frozenCopy(next));
        await enqueue(tx, [
          {
            kind: 'world.update_meta',
            worldId: id,
            payload: { worldId: id, patch: p },
            baseRevision: w.revision,
          },
        ]);
        return ok(summarize(next));
      });
    },
    deleteWorld: (id) =>
      run(WORLD_STORES, async (tx) => {
        if ((await getOne(tx, STORE.worlds, id)) === undefined) return err(notFound('world', id));
        const sent = await dropWorldOperations(tx, id);
        await tx.objectStore(STORE.worlds).delete(id);
        await tx.objectStore(STORE.layouts).delete(id);
        for (const store of [
          STORE.entities,
          STORE.relationships,
          STORE.scenarios,
          STORE.scenarioResults,
          STORE.reports,
        ] as const) {
          const keys = await tx.objectStore(store).index('byWorld').getAllKeys(id);
          for (const k of keys) await tx.objectStore(store).delete(k);
        }
        for (const e of await getByWorld<EventRecord>(tx, STORE.events, id)) {
          await tx.objectStore(STORE.events).put({ ...e, worldId: null, ...DRAFT });
        }
        if (sent)
          await enqueue(tx, [{ kind: 'world.delete', worldId: id, payload: { worldId: id } }]);
        return ok(undefined);
      }),
  };

  const scenarios: RepositorySet['scenarios'] = {
    createScenario: (input) => {
      const v = validateNewScenario(input);
      if (!v.ok) return Promise.resolve(v);
      const s = v.value;
      return run(SCENARIO_STORES, async (tx) => {
        if ((await getOne(tx, STORE.worlds, s.worldId)) === undefined) {
          return err(notFound('world', s.worldId));
        }
        const issues = unknownEntities(await entityKeys(tx, s.worldId), s.changes);
        if (issues.length > 0) return err(validation(issues));
        if ((await getOne(tx, STORE.scenarios, s.id)) !== undefined) {
          return err(conflict('scenario', 'already_exists'));
        }
        const sc = frozenCopy<Scenario>({ ...s, revision: 1 });
        const seq = await nextSeq(tx, 'scenarios');
        await tx.objectStore(STORE.scenarios).put({ ...sc, seq, ...DRAFT });
        await enqueue(tx, [
          {
            kind: 'scenario.upsert',
            worldId: s.worldId,
            payload: { mode: 'create', scenario: s },
          },
        ]);
        return ok(sc);
      });
    },
    getScenario: (id) =>
      run([STORE.scenarios], async (tx) => {
        const rec = await getOne<ScenarioRecord>(tx, STORE.scenarios, id);
        return rec
          ? ok(frozenCopy<Scenario>(without(rec, SEQ_KEYS)))
          : err(notFound('scenario', id));
      }),
    listScenarios: (worldId) =>
      run([STORE.worlds, STORE.scenarios], async (tx) => {
        if ((await getOne(tx, STORE.worlds, worldId)) === undefined) {
          return err(notFound('world', worldId));
        }
        const all = await getByWorld<ScenarioRecord>(tx, STORE.scenarios, worldId);
        return ok(bySeq(all).map((r) => frozenCopy<Scenario>(without(r, SEQ_KEYS))));
      }),
    updateScenario: (id, patch, expectedRevision) => {
      const v = validateScenarioPatch(patch);
      if (!v.ok) return Promise.resolve(v);
      const p = v.value;
      return run(SCENARIO_STORES, async (tx) => {
        const rec = await getOne<ScenarioRecord>(tx, STORE.scenarios, id);
        if (!rec) return err(notFound('scenario', id));
        if (rec.revision !== expectedRevision) {
          return err(conflict('scenario', 'revision_mismatch'));
        }
        if (p.changes && (await getOne(tx, STORE.worlds, rec.worldId)) !== undefined) {
          const issues = unknownEntities(await entityKeys(tx, rec.worldId), p.changes);
          if (issues.length > 0) return err(validation(issues));
        }
        const next: ScenarioRecord = {
          ...rec,
          name: p.name ?? rec.name,
          changes: p.changes ?? rec.changes,
          flowTypes: p.flowTypes ?? rec.flowTypes,
          revision: rec.revision + 1,
          ...DRAFT,
        };
        await tx.objectStore(STORE.scenarios).put(frozenCopy(next));
        await enqueue(tx, [
          {
            kind: 'scenario.upsert',
            worldId: rec.worldId,
            payload: { mode: 'update', id, patch: p },
            baseRevision: rec.revision,
          },
        ]);
        return ok(frozenCopy<Scenario>(without(next, SEQ_KEYS)));
      });
    },
    deleteScenario: (id) =>
      run(SCENARIO_DELETE_STORES, async (tx) => {
        const scenario = await getOne<ScenarioRecord>(tx, STORE.scenarios, id);
        if (scenario === undefined) return err(notFound('scenario', id));
        await tx.objectStore(STORE.scenarios).delete(id);
        // Results of the scenario and the reports built on them go with it (on delete cascade).
        const results = (await tx.objectStore(STORE.scenarioResults).getAll()) as ResultRecord[];
        const related = new Set<string>();
        for (const r of results.filter((x) => x.scenarioId === id)) {
          related.add(`result:${r.id}`);
          await tx.objectStore(STORE.scenarioResults).delete(r.id);
          const reports = await getByWorld<ReportRecord>(tx, STORE.reports, r.worldId);
          for (const rep of reports.filter((x) => x.scenarioResultId === r.id)) {
            related.add(`report:${rep.id}`);
            await tx.objectStore(STORE.reports).delete(rep.id);
          }
        }
        if (await dropOperations(tx, `scenario:${id}`, related)) {
          await enqueue(tx, [
            { kind: 'scenario.delete', worldId: scenario.worldId, payload: { id } },
          ]);
        }
        return ok(undefined);
      }),
  };

  const byTimeThenId =
    <T extends { id: string }>(time: (x: T) => number) =>
    (a: T, b: T): number =>
      time(a) - time(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const results: RepositorySet['results'] = {
    saveResult: (input) => {
      const v = validateStoredScenarioResult(input);
      if (!v.ok) return Promise.resolve(v);
      const rec = v.value;
      return run(RESULT_STORES, async (tx) => {
        const sc = await getOne<ScenarioRecord>(tx, STORE.scenarios, rec.scenarioId);
        if (sc?.worldId !== rec.worldId) return err(notFound('scenario', rec.scenarioId));
        const prior = await getOne<ResultRecord>(tx, STORE.scenarioResults, rec.id);
        if (prior) {
          const stripped = without(prior, META_KEYS);
          return deepEqual(stripped, rec)
            ? ok(frozenCopy<StoredScenarioResult>(stripped))
            : err(integrity('scenario_result', rec.id));
        }
        const stored = frozenCopy<StoredScenarioResult>(rec);
        await tx.objectStore(STORE.scenarioResults).put({ ...stored, ...DRAFT });
        await enqueue(tx, [
          { kind: 'result.insert', worldId: rec.worldId, payload: { record: rec } },
        ]);
        return ok(stored);
      });
    },
    getResult: (id) =>
      run([STORE.scenarioResults], async (tx) => {
        const rec = await getOne<ResultRecord>(tx, STORE.scenarioResults, id);
        return rec
          ? ok(frozenCopy<StoredScenarioResult>(without(rec, META_KEYS)))
          : err(notFound('scenario_result', id));
      }),
    listResults: (scenarioId) =>
      run(RESULT_STORES, async (tx) => {
        const sc = await getOne<ScenarioRecord>(tx, STORE.scenarios, scenarioId);
        if (!sc) return err(notFound('scenario', scenarioId));
        const all = await getByWorld<ResultRecord>(tx, STORE.scenarioResults, sc.worldId);
        const good: StoredScenarioResult[] = [];
        const failed: FailedRecord[] = [];
        for (const r of all.filter((x) => x.scenarioId === scenarioId)) {
          const stripped = without(r, META_KEYS);
          if (validateStoredScenarioResult(stripped).ok) {
            good.push(frozenCopy<StoredScenarioResult>(stripped));
          } else failed.push({ id: readableId(r), reason: 'invalid_record' });
        }
        return ok({ results: good.sort(byTimeThenId((r) => r.computedAt)), failed });
      }),
  };

  const reports: RepositorySet['reports'] = {
    saveReport: (input) => {
      const v = validateStoredReport(input);
      if (!v.ok) return Promise.resolve(v);
      const rec = v.value;
      return run(REPORT_STORES, async (tx) => {
        const result = await getOne<ResultRecord>(tx, STORE.scenarioResults, rec.scenarioResultId);
        if (result?.worldId !== rec.worldId) {
          return err(notFound('scenario_result', rec.scenarioResultId));
        }
        const prior = await getOne<ReportRecord>(tx, STORE.reports, rec.id);
        if (prior) {
          const stripped = without(prior, META_KEYS);
          return deepEqual(stripped, rec)
            ? ok(frozenCopy<StoredReport>(stripped))
            : err(integrity('impact_report', rec.id));
        }
        const stored = frozenCopy<StoredReport>(rec);
        await tx.objectStore(STORE.reports).put({ ...stored, ...DRAFT });
        await enqueue(tx, [
          { kind: 'report.insert', worldId: rec.worldId, payload: { record: rec } },
        ]);
        return ok(stored);
      });
    },
    getReport: (id) =>
      run([STORE.reports], async (tx) => {
        const rec = await getOne<ReportRecord>(tx, STORE.reports, id);
        return rec
          ? ok(frozenCopy<StoredReport>(without(rec, META_KEYS)))
          : err(notFound('impact_report', id));
      }),
    deleteReport: (id) =>
      run([STORE.reports], async (tx) => {
        const rec = await getOne<ReportRecord>(tx, STORE.reports, id);
        if (rec === undefined) return err(notFound('impact_report', id));
        await tx.objectStore(STORE.reports).delete(id);
        // A report that never left the device just loses its queued insert. One the cloud may
        // hold is deleted there by a queued `report.delete`, so this works offline (design 16.16).
        if (await dropOperations(tx, `report:${id}`)) {
          await enqueue(tx, [{ kind: 'report.delete', worldId: rec.worldId, payload: { id } }]);
        }
        return ok(undefined);
      }),
    listReports: (worldId) =>
      run([STORE.worlds, STORE.reports], async (tx) => {
        if ((await getOne(tx, STORE.worlds, worldId)) === undefined) {
          return err(notFound('world', worldId));
        }
        const all = await getByWorld<ReportRecord>(tx, STORE.reports, worldId);
        const good: StoredReport[] = [];
        const failed: FailedRecord[] = [];
        for (const r of all) {
          const stripped = without(r, META_KEYS);
          if (validateStoredReport(stripped).ok) good.push(frozenCopy<StoredReport>(stripped));
          else failed.push({ id: readableId(r), reason: 'invalid_record' });
        }
        return ok({ reports: good.sort(byTimeThenId((r) => r.createdAt)), failed });
      }),
  };

  /** The id of a stored record for a skipped-record report, or `null` when it is not a string. */
  const readableId = (r: { readonly id?: unknown }): string | null =>
    typeof r.id === 'string' && r.id !== '' ? r.id : null;

  const emptyLayout = (worldId: string): StoredLayout => ({ worldId, positions: {}, revision: 0 });

  async function readLayout(tx: Tx, worldId: string): Promise<StoredLayout> {
    const rec = await getOne<LayoutRecord>(tx, STORE.layouts, worldId);
    return rec ? without(rec, META_KEYS) : emptyLayout(worldId);
  }

  /** Writes `positions` as the next revision, keeping the replaced stored layout as `previous`. */
  async function writeLayout(
    tx: Tx,
    cur: StoredLayout,
    positions: StoredLayout['positions'],
  ): Promise<StoredLayout> {
    const next = frozenCopy<StoredLayout>({
      worldId: cur.worldId,
      positions,
      revision: cur.revision + 1,
      ...(cur.revision > 0
        ? { previous: { positions: cur.positions, revision: cur.revision } }
        : {}),
    });
    await tx.objectStore(STORE.layouts).put({ ...next, ...DRAFT });
    return next;
  }

  const layouts: RepositorySet['layouts'] = {
    getLayout: (worldId) =>
      run(LAYOUT_STORES, async (tx) =>
        (await getOne(tx, STORE.worlds, worldId)) === undefined
          ? err(notFound('world', worldId))
          : ok(frozenCopy(await readLayout(tx, worldId))),
      ),
    applyLayout: (worldId, localMoves, expectedRevision) => {
      const v = validateLayoutMoves(localMoves);
      if (!v.ok) return Promise.resolve(v);
      return run(LAYOUT_STORES, async (tx) => {
        if ((await getOne(tx, STORE.worlds, worldId)) === undefined) {
          return err(notFound('world', worldId));
        }
        const known = await entityKeys(tx, worldId);
        const issues = Object.keys(v.value).flatMap((k, i) =>
          known.has(k) ? [] : [{ field: `moves[${String(i)}]`, issue: 'unknown_entity' }],
        );
        if (issues.length > 0) return err(validation(issues));
        const cur = await readLayout(tx, worldId);
        if (cur.revision !== expectedRevision) return err(conflict('layout', 'revision_mismatch'));
        const written = await writeLayout(tx, cur, mergeMoves(cur.positions, v.value));
        await enqueue(tx, [
          { kind: 'layout.apply', worldId, payload: { worldId, localMoves: v.value } },
        ]);
        return ok(written);
      });
    },
    resetLayout: (worldId, expectedRevision) =>
      run(LAYOUT_STORES, async (tx) => {
        if ((await getOne(tx, STORE.worlds, worldId)) === undefined) {
          return err(notFound('world', worldId));
        }
        const cur = await readLayout(tx, worldId);
        if (cur.revision !== expectedRevision) return err(conflict('layout', 'revision_mismatch'));
        const written = await writeLayout(tx, cur, {});
        await enqueue(tx, [{ kind: 'layout.reset', worldId, payload: { worldId } }]);
        return ok(written);
      }),
    restorePreviousLayout: (worldId, expectedRevision) =>
      run(LAYOUT_STORES, async (tx) => {
        if ((await getOne(tx, STORE.worlds, worldId)) === undefined) {
          return err(notFound('world', worldId));
        }
        const cur = await readLayout(tx, worldId);
        if (cur.revision !== expectedRevision) return err(conflict('layout', 'revision_mismatch'));
        if (!cur.previous) return err(conflict('layout', 'invalid_transition'));
        const written = await writeLayout(tx, cur, cur.previous.positions);
        await enqueue(tx, [
          {
            kind: 'layout.restore_previous',
            worldId,
            payload: { worldId, positions: cur.previous.positions },
          },
        ]);
        return ok(written);
      }),
  };

  async function readEvents(tx: Tx, recs: EventRecord[]): Promise<ProvenanceEvent[]> {
    const [txs, checks] = (await Promise.all([
      tx.objectStore(STORE.transactions).getAll(),
      tx.objectStore(STORE.verifications).getAll(),
    ])) as [TxRecord[], VerificationRecord[]];
    return bySeq(recs).map((rec) =>
      frozenCopy<ProvenanceEvent>({
        ...without(rec, SEQ_KEYS),
        transactions: bySeq(txs.filter((t) => t.eventId === rec.id)).map((t) =>
          without(t, ['eventId', ...SEQ_KEYS]),
        ),
        verifications: bySeq(checks.filter((c) => c.eventId === rec.id)).map((c) =>
          without(c, ['eventId', ...SEQ_KEYS]),
        ),
      }),
    );
  }

  async function readEvent(tx: Tx, id: string): Promise<ProvenanceEvent | undefined> {
    const rec = await getOne<EventRecord>(tx, STORE.events, id);
    return rec ? (await readEvents(tx, [rec]))[0] : undefined;
  }

  async function mustReadEvent(tx: Tx, id: string): Promise<ProvenanceEvent> {
    const e = await readEvent(tx, id);
    if (!e) throw new Error('event vanished inside its transaction');
    return e;
  }

  const stripTx = (t: TxRecord): AnchorTx => frozenCopy(without(t, ['eventId', ...SEQ_KEYS]));

  const provenance: RepositorySet['provenance'] = {
    appendEvent: async (input) => {
      const v = validateNewProvenanceEvent(input);
      if (!v.ok) return v;
      const e = v.value;
      // The event hash must be keccak256 of the canonical JSON (same rule as the cloud adapter).
      // This runs before the transaction opens: an IndexedDB transaction does not survive an
      // await on anything but its own requests.
      const hasher = await loadHasher();
      if (!hasher) return err(unavailable());
      const computed = hashCanonicalJson(e.canonicalJson, hasher);
      if (!computed.ok || computed.value !== e.eventHash) {
        return err(validation([{ field: 'eventHash', issue: 'mismatch' }]));
      }
      return run(EVENT_STORES, async (tx) => {
        const existing = await getOne<EventRecord>(tx, STORE.events, e.id);
        if (existing) {
          return deepEqual(without(existing, [...SEQ_KEYS, 'createdAt']), e)
            ? ok(await mustReadEvent(tx, e.id))
            : err(integrity('provenance_event', e.id));
        }
        if (e.worldId !== null && (await getOne(tx, STORE.worlds, e.worldId)) === undefined) {
          return err(notFound('world', e.worldId));
        }
        const sameHash: unknown = await tx
          .objectStore(STORE.events)
          .index('byEventHash')
          .get(e.eventHash);
        if (sameHash !== undefined) return err(conflict('provenance_event', 'already_exists'));
        const rec: EventRecord = {
          ...e,
          createdAt: now(),
          seq: await nextSeq(tx, 'events'),
          ...DRAFT,
        };
        await tx.objectStore(STORE.events).put(frozenCopy(rec));
        await enqueue(tx, [{ kind: 'event.insert', worldId: e.worldId, payload: { event: e } }]);
        return ok(await mustReadEvent(tx, e.id));
      });
    },
    getEvent: async (id) => {
      const hasher = await loadHasher();
      if (!hasher) return err(unavailable());
      return run(EVENT_STORES, async (tx) => {
        const e = await readEvent(tx, id);
        if (!e) return err(notFound('provenance_event', id));
        return eventHashMatches(e, hasher) ? ok(e) : err(integrity('provenance_event', id));
      });
    },
    listEvents: async (filter) => {
      const hasher = await loadHasher();
      if (!hasher) return err(unavailable());
      return run(EVENT_STORES, async (tx) => {
        const all = (await tx.objectStore(STORE.events).getAll()) as EventRecord[];
        const worldId = filter?.worldId;
        const picked = worldId === undefined ? all : all.filter((e) => e.worldId === worldId);
        const events: ProvenanceEvent[] = [];
        const failed: FailedProvenanceRecord[] = [];
        for (const e of await readEvents(tx, picked)) {
          if (eventHashMatches(e, hasher)) events.push(e);
          else failed.push({ id: e.id, reason: 'hash_mismatch' });
        }
        return ok({ events, failed });
      });
    },
    deleteEvent: (id) =>
      run(EVENT_STORES, async (tx) => {
        if ((await getOne(tx, STORE.events, id)) === undefined) {
          return err(notFound('provenance_event', id));
        }
        await tx.objectStore(STORE.events).delete(id);
        const related = new Set<string>();
        for (const store of [STORE.transactions, STORE.verifications] as const) {
          const keys = await tx.objectStore(store).index('byEvent').getAllKeys(id);
          for (const k of keys) {
            related.add(`${store === STORE.transactions ? 'tx' : 'verification'}:${k as string}`);
            await tx.objectStore(store).delete(k);
          }
        }
        if (await dropOperations(tx, `event:${id}`, related)) {
          await enqueue(tx, [{ kind: 'event.delete', worldId: null, payload: { id } }]);
        }
        return ok(undefined);
      }),
    addTransaction: (eventId, transaction) => {
      const v = validateAnchorTx(transaction);
      if (!v.ok) return Promise.resolve(v);
      const t = v.value;
      return run(EVENT_STORES, async (tx) => {
        if ((await getOne(tx, STORE.events, eventId)) === undefined) {
          return err(notFound('provenance_event', eventId));
        }
        const found = await getOne<TxRecord>(tx, STORE.transactions, t.id);
        if (found) {
          return found.eventId === eventId && deepEqual(stripTx(found), t)
            ? ok(stripTx(found))
            : err(integrity('anchor_transaction', t.id));
        }
        if (
          (await tx.objectStore(STORE.transactions).index('byTxHash').get(t.txHash)) !== undefined
        ) {
          return err(conflict('anchor_transaction', 'already_exists'));
        }
        const stored = frozenCopy(t);
        const seq = await nextSeq(tx, 'transactions');
        await tx.objectStore(STORE.transactions).put({ ...stored, eventId, seq, ...DRAFT });
        await enqueue(tx, [
          { kind: 'tx.insert', worldId: null, payload: { eventId, transaction: t } },
        ]);
        return ok(stored);
      });
    },
    updateTransactionReceipt: (transactionId, update) => {
      const v = validateReceiptUpdate(update);
      if (!v.ok) return Promise.resolve(v);
      const u = v.value;
      return run(EVENT_STORES, async (tx) => {
        const rec = await getOne<TxRecord>(tx, STORE.transactions, transactionId);
        if (!rec) return err(notFound('anchor_transaction', transactionId));
        if (rec.receipt !== 'pending') {
          return rec.receipt === u.receipt && rec.blockNumber === u.blockNumber
            ? ok(stripTx(rec))
            : err(conflict('anchor_transaction', 'invalid_transition'));
        }
        const next: TxRecord = {
          ...without(rec, ['blockNumber']),
          receipt: u.receipt,
          ...(u.blockNumber === undefined ? {} : { blockNumber: u.blockNumber }),
          ...DRAFT,
        };
        await tx.objectStore(STORE.transactions).put(frozenCopy(next));
        await enqueue(tx, [
          { kind: 'tx.update_receipt', worldId: null, payload: { transactionId, update: u } },
        ]);
        return ok(stripTx(next));
      });
    },
    addVerification: (eventId, check) => {
      const checked = validateVerificationCheck(check);
      if (!checked.ok) return Promise.resolve(checked);
      // A stored check always carries an explicit restored flag: absent means false (made here).
      const c: VerificationCheck = { ...checked.value, restored: checked.value.restored ?? false };
      return run(EVENT_STORES, async (tx) => {
        if ((await getOne(tx, STORE.events, eventId)) === undefined) {
          return err(notFound('provenance_event', eventId));
        }
        const prior = await getOne<VerificationRecord>(tx, STORE.verifications, c.id);
        if (prior) {
          const stripped = without(prior, ['eventId', ...SEQ_KEYS]);
          return prior.eventId === eventId && deepEqual(stripped, c)
            ? ok(frozenCopy<VerificationCheck>(stripped))
            : err(integrity('verification_check', c.id));
        }
        const stored = frozenCopy(c);
        const seq = await nextSeq(tx, 'verifications');
        await tx.objectStore(STORE.verifications).put({ ...stored, eventId, seq, ...DRAFT });
        await enqueue(tx, [
          { kind: 'verification.insert', worldId: null, payload: { eventId, check: c } },
        ]);
        return ok(stored);
      });
    },
  };

  return { worlds, scenarios, results, reports, layouts, provenance };
}
