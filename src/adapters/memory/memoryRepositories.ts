/**
 * In-memory repositories. TEMPORARY and NON-PERSISTENT: data lives only in the object returned by
 * `createInMemoryRepositories` and is lost when it is dropped. This is never cloud or local
 * persistence, and nothing stored here is an anchored transaction. Use it for tests, previews
 * and as the reference implementation for the repository contract suite.
 *
 * Each call creates isolated state (no module-level mutable state). Stored values are deep-frozen
 * copies, so callers can neither mutate stored data nor be affected by later changes to inputs.
 */
import { eventHashMatches, hashCanonicalJson, type Keccak256 } from '../../core/events';
import { mergeMoves } from '../../core/layout';
import { deepEqual, frozenCopy } from '../../core/model/immutable';
import type {
  AnchorTx,
  ProvenanceEvent,
  Scenario,
  ScenarioChange,
  StoredLayout,
  StoredReport,
  StoredScenarioResult,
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
import { conflict, err, integrity, notFound, ok, unavailable, validation } from '../../core/result';
import { loadKeccak256 } from '../chain/lazyKeccak';
import type {
  FailedProvenanceRecord,
  LayoutRepository,
  ProvenanceRepository,
  ReportRepository,
  RepositorySet,
  ScenarioRepository,
  ScenarioResultRepository,
  WorldRepository,
} from '../../services/repositories';

export interface InMemoryOptions {
  /** Clock for server-assigned `createdAt`. Defaults to `Date.now`. */
  readonly now?: () => number;
  /** Keccak-256 used to check `eventHash` on write. Defaults to the production one, loaded lazily. */
  readonly keccak256?: Keccak256;
}

interface State {
  readonly now: () => number;
  /** Resolves the Keccak-256 used to check `eventHash` on write. */
  readonly keccak256: () => Promise<Keccak256>;
  readonly worlds: Map<string, World>;
  readonly scenarios: Map<string, Scenario>;
  readonly events: Map<string, ProvenanceEvent>;
  readonly layouts: Map<string, StoredLayout>;
  readonly results: Map<string, StoredScenarioResult>;
  readonly reports: Map<string, StoredReport>;
}

function withoutKeys<T extends object, K extends keyof T>(
  value: T,
  keys: readonly K[],
): Omit<T, K> {
  const out = { ...value };
  for (const k of keys) Reflect.deleteProperty(out, k);
  return out;
}

function summarize(w: World): WorldSummary {
  const { entities, relationships, ...rest } = w;
  return frozenCopy({
    ...rest,
    entityCount: entities.length,
    relationshipCount: relationships.length,
  });
}

function unknownEntities(world: World, changes: readonly ScenarioChange[]) {
  const keys = new Set(world.entities.map((e) => e.key));
  return changes.flatMap((c, i) =>
    keys.has(c.entityKey)
      ? []
      : [{ field: `changes[${String(i)}].entityKey`, issue: 'unknown_entity' }],
  );
}

function worldRepository(s: State): WorldRepository {
  return {
    createWorld: (input) => {
      const v = validateNewWorld(input);
      if (!v.ok) return Promise.resolve(v);
      if (s.worlds.has(v.value.id))
        return Promise.resolve(err(conflict('world', 'already_exists')));
      const world = frozenCopy<World>({ ...v.value, revision: 1, createdAt: s.now() });
      s.worlds.set(world.id, world);
      return Promise.resolve(ok(world));
    },
    getWorld: (id) => {
      const w = s.worlds.get(id);
      return Promise.resolve(w ? ok(w) : err(notFound('world', id)));
    },
    listWorlds: () => Promise.resolve(ok([...s.worlds.values()].map(summarize))),
    updateWorldMetadata: (id, patch, expectedRevision) => {
      const v = validateWorldMetadataPatch(patch);
      if (!v.ok) return Promise.resolve(v);
      const w = s.worlds.get(id);
      if (!w) return Promise.resolve(err(notFound('world', id)));
      if (w.revision !== expectedRevision) {
        return Promise.resolve(err(conflict('world', 'revision_mismatch')));
      }
      const rest = withoutKeys(w, ['description']);
      const p = v.value;
      const description =
        p.description === undefined ? w.description : (p.description ?? undefined);
      const next = frozenCopy<World>({
        ...rest,
        ...(description === undefined ? {} : { description }),
        name: p.name ?? w.name,
        flowTypes: p.flowTypes ?? w.flowTypes,
        revision: w.revision + 1,
      });
      s.worlds.set(id, next);
      return Promise.resolve(ok(summarize(next)));
    },
    deleteWorld: (id) => {
      if (!s.worlds.delete(id)) return Promise.resolve(err(notFound('world', id)));
      s.layouts.delete(id);
      for (const [sid, sc] of s.scenarios) if (sc.worldId === id) s.scenarios.delete(sid);
      dropRecordsOfWorld(s, id);
      for (const [eid, ev] of s.events) {
        if (ev.worldId === id) s.events.set(eid, frozenCopy({ ...ev, worldId: null }));
      }
      return Promise.resolve(ok(undefined));
    },
  };
}

function scenarioRepository(s: State): ScenarioRepository {
  return {
    createScenario: (input) => {
      const v = validateNewScenario(input);
      if (!v.ok) return Promise.resolve(v);
      const world = s.worlds.get(v.value.worldId);
      if (!world) return Promise.resolve(err(notFound('world', v.value.worldId)));
      const issues = unknownEntities(world, v.value.changes);
      if (issues.length > 0) return Promise.resolve(err(validation(issues)));
      if (s.scenarios.has(v.value.id)) {
        return Promise.resolve(err(conflict('scenario', 'already_exists')));
      }
      const sc = frozenCopy<Scenario>({ ...v.value, revision: 1 });
      s.scenarios.set(sc.id, sc);
      return Promise.resolve(ok(sc));
    },
    getScenario: (id) => {
      const sc = s.scenarios.get(id);
      return Promise.resolve(sc ? ok(sc) : err(notFound('scenario', id)));
    },
    listScenarios: (worldId) => {
      if (!s.worlds.has(worldId)) return Promise.resolve(err(notFound('world', worldId)));
      return Promise.resolve(ok([...s.scenarios.values()].filter((x) => x.worldId === worldId)));
    },
    updateScenario: (id, patch, expectedRevision) => {
      const v = validateScenarioPatch(patch);
      if (!v.ok) return Promise.resolve(v);
      const sc = s.scenarios.get(id);
      if (!sc) return Promise.resolve(err(notFound('scenario', id)));
      if (sc.revision !== expectedRevision) {
        return Promise.resolve(err(conflict('scenario', 'revision_mismatch')));
      }
      const world = s.worlds.get(sc.worldId);
      if (world && v.value.changes) {
        const issues = unknownEntities(world, v.value.changes);
        if (issues.length > 0) return Promise.resolve(err(validation(issues)));
      }
      const next = frozenCopy<Scenario>({
        ...sc,
        name: v.value.name ?? sc.name,
        changes: v.value.changes ?? sc.changes,
        flowTypes: v.value.flowTypes ?? sc.flowTypes,
        revision: sc.revision + 1,
      });
      s.scenarios.set(id, next);
      return Promise.resolve(ok(next));
    },
    deleteScenario: (id) => {
      if (!s.scenarios.delete(id)) return Promise.resolve(err(notFound('scenario', id)));
      for (const [rid, r] of s.results) if (r.scenarioId === id) dropResult(s, rid);
      return Promise.resolve(ok(undefined));
    },
  };
}

/** Removes a result and the reports that depend on it (on delete cascade). */
function dropResult(s: State, id: string): void {
  s.results.delete(id);
  for (const [rid, r] of s.reports) if (r.scenarioResultId === id) s.reports.delete(rid);
}

function dropRecordsOfWorld(s: State, worldId: string): void {
  for (const [rid, r] of s.results) if (r.worldId === worldId) s.results.delete(rid);
  for (const [rid, r] of s.reports) if (r.worldId === worldId) s.reports.delete(rid);
}

const byTimeThenId =
  <T extends { id: string }>(time: (x: T) => number) =>
  (a: T, b: T): number =>
    time(a) - time(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function resultRepository(s: State): ScenarioResultRepository {
  return {
    saveResult: (input) => {
      const v = validateStoredScenarioResult(input);
      if (!v.ok) return Promise.resolve(v);
      const sc = s.scenarios.get(v.value.scenarioId);
      if (sc?.worldId !== v.value.worldId) {
        return Promise.resolve(err(notFound('scenario', v.value.scenarioId)));
      }
      const prior = s.results.get(v.value.id);
      if (prior) {
        return Promise.resolve(
          deepEqual(prior, v.value) ? ok(prior) : err(integrity('scenario_result', v.value.id)),
        );
      }
      const stored = frozenCopy<StoredScenarioResult>(v.value);
      s.results.set(stored.id, stored);
      return Promise.resolve(ok(stored));
    },
    getResult: (id) => {
      const r = s.results.get(id);
      return Promise.resolve(r ? ok(r) : err(notFound('scenario_result', id)));
    },
    listResults: (scenarioId) => {
      if (!s.scenarios.has(scenarioId)) {
        return Promise.resolve(err(notFound('scenario', scenarioId)));
      }
      return Promise.resolve(
        // Records are validated on save and frozen, so none can be unreadable here.
        ok({
          results: [...s.results.values()]
            .filter((r) => r.scenarioId === scenarioId)
            .sort(byTimeThenId((r) => r.computedAt)),
          failed: [],
        }),
      );
    },
  };
}

function reportRepository(s: State): ReportRepository {
  return {
    saveReport: (input) => {
      const v = validateStoredReport(input);
      if (!v.ok) return Promise.resolve(v);
      const result = s.results.get(v.value.scenarioResultId);
      if (result?.worldId !== v.value.worldId) {
        return Promise.resolve(err(notFound('scenario_result', v.value.scenarioResultId)));
      }
      const prior = s.reports.get(v.value.id);
      if (prior) {
        return Promise.resolve(
          deepEqual(prior, v.value) ? ok(prior) : err(integrity('impact_report', v.value.id)),
        );
      }
      const stored = frozenCopy<StoredReport>(v.value);
      s.reports.set(stored.id, stored);
      return Promise.resolve(ok(stored));
    },
    getReport: (id) => {
      const r = s.reports.get(id);
      return Promise.resolve(r ? ok(r) : err(notFound('impact_report', id)));
    },
    deleteReport: (id) => {
      if (!s.reports.delete(id)) return Promise.resolve(err(notFound('impact_report', id)));
      return Promise.resolve(ok(undefined));
    },
    listReports: (worldId) => {
      if (!s.worlds.has(worldId)) return Promise.resolve(err(notFound('world', worldId)));
      return Promise.resolve(
        // Records are validated on save and frozen, so none can be unreadable here.
        ok({
          reports: [...s.reports.values()]
            .filter((r) => r.worldId === worldId)
            .sort(byTimeThenId((r) => r.createdAt)),
          failed: [],
        }),
      );
    },
  };
}

function currentLayout(s: State, worldId: string): StoredLayout {
  return (
    s.layouts.get(worldId) ?? frozenCopy<StoredLayout>({ worldId, positions: {}, revision: 0 })
  );
}

function layoutRepository(s: State): LayoutRepository {
  /** Writes `positions` as the next revision, keeping the replaced stored layout as `previous`. */
  const write = (cur: StoredLayout, positions: StoredLayout['positions']): StoredLayout => {
    const next = frozenCopy<StoredLayout>({
      worldId: cur.worldId,
      positions,
      revision: cur.revision + 1,
      ...(cur.revision > 0
        ? { previous: { positions: cur.positions, revision: cur.revision } }
        : {}),
    });
    s.layouts.set(cur.worldId, next);
    return next;
  };
  return {
    getLayout: (worldId) =>
      Promise.resolve(
        s.worlds.has(worldId) ? ok(currentLayout(s, worldId)) : err(notFound('world', worldId)),
      ),
    applyLayout: (worldId, localMoves, expectedRevision) => {
      const v = validateLayoutMoves(localMoves);
      if (!v.ok) return Promise.resolve(v);
      const world = s.worlds.get(worldId);
      if (!world) return Promise.resolve(err(notFound('world', worldId)));
      const known = new Set(world.entities.map((e) => e.key));
      const issues = Object.keys(v.value).flatMap((k, i) =>
        known.has(k) ? [] : [{ field: `moves[${String(i)}]`, issue: 'unknown_entity' }],
      );
      if (issues.length > 0) return Promise.resolve(err(validation(issues)));
      const cur = currentLayout(s, worldId);
      if (cur.revision !== expectedRevision) {
        return Promise.resolve(err(conflict('layout', 'revision_mismatch')));
      }
      return Promise.resolve(ok(write(cur, mergeMoves(cur.positions, v.value))));
    },
    resetLayout: (worldId, expectedRevision) => {
      if (!s.worlds.has(worldId)) return Promise.resolve(err(notFound('world', worldId)));
      const cur = currentLayout(s, worldId);
      if (cur.revision !== expectedRevision) {
        return Promise.resolve(err(conflict('layout', 'revision_mismatch')));
      }
      return Promise.resolve(ok(write(cur, {})));
    },
    restorePreviousLayout: (worldId, expectedRevision) => {
      if (!s.worlds.has(worldId)) return Promise.resolve(err(notFound('world', worldId)));
      const cur = currentLayout(s, worldId);
      if (cur.revision !== expectedRevision) {
        return Promise.resolve(err(conflict('layout', 'revision_mismatch')));
      }
      if (!cur.previous) return Promise.resolve(err(conflict('layout', 'invalid_transition')));
      return Promise.resolve(ok(write(cur, cur.previous.positions)));
    },
  };
}

function eventContent(e: ProvenanceEvent): unknown {
  return withoutKeys(e, ['createdAt', 'transactions', 'verifications']);
}

function findTransaction(
  s: State,
  id: string,
): { event: ProvenanceEvent; tx: AnchorTx } | undefined {
  for (const event of s.events.values()) {
    const tx = event.transactions.find((t) => t.id === id);
    if (tx) return { event, tx };
  }
  return undefined;
}

async function loadHasher(s: State): Promise<Keccak256 | null> {
  try {
    return await s.keccak256();
  } catch {
    return null;
  }
}

function provenanceRepository(s: State): ProvenanceRepository {
  return {
    appendEvent: async (input) => {
      const v = validateNewProvenanceEvent(input);
      if (!v.ok) return v;
      // The event hash must be keccak256 of the canonical JSON (same rule as the cloud adapter).
      const keccak256 = await loadHasher(s);
      if (!keccak256) return err(unavailable());
      const computed = hashCanonicalJson(v.value.canonicalJson, keccak256);
      if (!computed.ok || computed.value !== v.value.eventHash) {
        return err(validation([{ field: 'eventHash', issue: 'mismatch' }]));
      }
      const existing = s.events.get(v.value.id);
      if (existing) {
        return Promise.resolve(
          deepEqual(eventContent(existing), v.value)
            ? ok(existing)
            : err(integrity('provenance_event', v.value.id)),
        );
      }
      if (v.value.worldId !== null && !s.worlds.has(v.value.worldId)) {
        return Promise.resolve(err(notFound('world', v.value.worldId)));
      }
      for (const e of s.events.values()) {
        if (e.eventHash === v.value.eventHash) {
          return Promise.resolve(err(conflict('provenance_event', 'already_exists')));
        }
      }
      const ev = frozenCopy<ProvenanceEvent>({
        ...v.value,
        createdAt: s.now(),
        transactions: [],
        verifications: [],
      });
      s.events.set(ev.id, ev);
      return Promise.resolve(ok(ev));
    },
    getEvent: async (id) => {
      const e = s.events.get(id);
      if (!e) return err(notFound('provenance_event', id));
      const keccak256 = await loadHasher(s);
      if (!keccak256) return err(unavailable());
      return eventHashMatches(e, keccak256) ? ok(e) : err(integrity('provenance_event', id));
    },
    listEvents: async (filter) => {
      const all = [...s.events.values()];
      const worldId = filter?.worldId;
      const picked = worldId === undefined ? all : all.filter((e) => e.worldId === worldId);
      const keccak256 = await loadHasher(s);
      if (!keccak256) return err(unavailable());
      const events: ProvenanceEvent[] = [];
      const failed: FailedProvenanceRecord[] = [];
      for (const e of picked) {
        if (eventHashMatches(e, keccak256)) events.push(e);
        else failed.push({ id: e.id, reason: 'hash_mismatch' });
      }
      return ok({ events, failed });
    },
    deleteEvent: (id) =>
      Promise.resolve(s.events.delete(id) ? ok(undefined) : err(notFound('provenance_event', id))),
    addTransaction: (eventId, transaction) => {
      const v = validateAnchorTx(transaction);
      if (!v.ok) return Promise.resolve(v);
      const event = s.events.get(eventId);
      if (!event) return Promise.resolve(err(notFound('provenance_event', eventId)));
      const found = findTransaction(s, v.value.id);
      if (found) {
        const same = found.event.id === eventId && deepEqual(found.tx, v.value);
        return Promise.resolve(
          same ? ok(found.tx) : err(integrity('anchor_transaction', v.value.id)),
        );
      }
      for (const e of s.events.values()) {
        if (e.transactions.some((t) => t.txHash === v.value.txHash)) {
          return Promise.resolve(err(conflict('anchor_transaction', 'already_exists')));
        }
      }
      const tx = frozenCopy(v.value);
      s.events.set(eventId, frozenCopy({ ...event, transactions: [...event.transactions, tx] }));
      return Promise.resolve(ok(tx));
    },
    updateTransactionReceipt: (transactionId, update) => {
      const v = validateReceiptUpdate(update);
      if (!v.ok) return Promise.resolve(v);
      const found = findTransaction(s, transactionId);
      if (!found) return Promise.resolve(err(notFound('anchor_transaction', transactionId)));
      const { event, tx } = found;
      if (tx.receipt !== 'pending') {
        const same = tx.receipt === v.value.receipt && tx.blockNumber === v.value.blockNumber;
        return Promise.resolve(
          same ? ok(tx) : err(conflict('anchor_transaction', 'invalid_transition')),
        );
      }
      const rest = withoutKeys(tx, ['blockNumber']);
      const next = frozenCopy<AnchorTx>({
        ...rest,
        receipt: v.value.receipt,
        ...(v.value.blockNumber === undefined ? {} : { blockNumber: v.value.blockNumber }),
      });
      s.events.set(
        event.id,
        frozenCopy({
          ...event,
          transactions: event.transactions.map((t) => (t.id === tx.id ? next : t)),
        }),
      );
      return Promise.resolve(ok(next));
    },
    addVerification: (eventId, check) => {
      const checked = validateVerificationCheck(check);
      if (!checked.ok) return Promise.resolve(checked);
      // A stored check always carries an explicit restored flag: absent means false (made here).
      const v = { value: { ...checked.value, restored: checked.value.restored ?? false } };
      const event = s.events.get(eventId);
      if (!event) return Promise.resolve(err(notFound('provenance_event', eventId)));
      for (const e of s.events.values()) {
        const prior = e.verifications.find((x) => x.id === v.value.id);
        if (prior) {
          const same = e.id === eventId && deepEqual(prior, v.value);
          return Promise.resolve(
            same ? ok(prior) : err(integrity('verification_check', v.value.id)),
          );
        }
      }
      const vc = frozenCopy(v.value);
      s.events.set(eventId, frozenCopy({ ...event, verifications: [...event.verifications, vc] }));
      return Promise.resolve(ok(vc));
    },
  };
}

export function createInMemoryRepositories(options: InMemoryOptions = {}): RepositorySet {
  const injected = options.keccak256;
  const state: State = {
    now: options.now ?? (() => Date.now()),
    keccak256: injected ? () => Promise.resolve(injected) : loadKeccak256,
    worlds: new Map(),
    scenarios: new Map(),
    events: new Map(),
    layouts: new Map(),
    results: new Map(),
    reports: new Map(),
  };
  return {
    worlds: worldRepository(state),
    scenarios: scenarioRepository(state),
    results: resultRepository(state),
    reports: reportRepository(state),
    layouts: layoutRepository(state),
    provenance: provenanceRepository(state),
  };
}
