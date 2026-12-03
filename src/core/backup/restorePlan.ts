/**
 * Restore planning (R-18.3, R-18.4, design 11.2 as amended by 16.8). Pure: Keccak-256 and the id
 * source are injected, nothing is stored here.
 *
 * `checkBackupIntegrity` recomputes what a parsed file only claims: the dataset hash of the
 * entities and relationships, and the hash of every provenance event. `planRestore` turns a parsed
 * file into the records to write:
 *
 * - The world, scenarios, results, reports, events, transactions and checks get new ids from
 *   `newId`, and the links between them are rewritten. Keys, payloads, salts and event hashes are
 *   kept exactly, so verification stays valid (the payload holds no world id, R-8.2).
 * - Every transaction is `restored: true` with receipt `pending`; every check is `restored: true`.
 *   Nothing restored claims anything about the chain.
 * - An event whose recomputed hash differs from its stored hash is not planned. It is listed in
 *   `skippedEvents`: it must never come back as a valid record.
 */
import { computeDatasetHash, eventHashMatches, parseJsonSafely, type Keccak256 } from '../events';
import type {
  AnchorTx,
  Hex,
  NewProvenanceEvent,
  NewScenario,
  NewWorld,
  StoredPositions,
  StoredReport,
  StoredScenarioResult,
  VerificationCheck,
} from '../model/types';
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError } from '../result/errors';
import type { BackupFile } from './types';

export interface DatasetHashCheck {
  /** The hash written in the file, if any. */
  readonly recorded: Hex | undefined;
  /** The hash of the entities and relationships in the file. */
  readonly recomputed: Hex;
  /** `null` when the file records no hash to compare with. */
  readonly matches: boolean | null;
}

export interface BackupIntegrity {
  readonly datasetHash: DatasetHashCheck;
  /** File ids of events whose `keccak256(canonicalJson)` is not their `eventHash`. */
  readonly eventHashMismatches: readonly string[];
  /**
   * File ids of events whose payload names a dataset hash other than the recomputed one. Filled
   * only when the file's recorded dataset hash does not match (R-18.3 AC4): those records are for
   * data that is not what the file holds.
   */
  readonly datasetMismatchEvents: readonly string[];
}

export function checkBackupIntegrity(
  file: BackupFile,
  keccak256: Keccak256,
): Result<BackupIntegrity, ValidationError> {
  const computed = computeDatasetHash(file, keccak256);
  if (!computed.ok) return computed;
  const recomputed = computed.value;
  const recorded = file.world.datasetHash;
  const matches = recorded === undefined ? null : recorded === recomputed;
  const eventHashMismatches: string[] = [];
  const datasetMismatchEvents: string[] = [];
  for (const event of file.provenance) {
    if (!eventHashMatches(event, keccak256)) {
      eventHashMismatches.push(event.id);
      continue;
    }
    if (matches === false) {
      const parsed = parseJsonSafely(event.canonicalJson);
      const named =
        parsed.ok && typeof parsed.value === 'object' && parsed.value !== null
          ? (parsed.value as Record<string, unknown>).worldDatasetHash
          : undefined;
      if (named !== recomputed) datasetMismatchEvents.push(event.id);
    }
  }
  return ok({
    datasetHash: { recorded, recomputed, matches },
    eventHashMismatches,
    datasetMismatchEvents,
  });
}

export interface PlannedEvent {
  /** The id the event had in the file. */
  readonly originalId: string;
  readonly event: NewProvenanceEvent;
  /** Every transaction as `restored: true`, receipt `pending`, with a new id. */
  readonly transactions: readonly AnchorTx[];
  /** Every check as `restored: true`, with a new id. */
  readonly verifications: readonly VerificationCheck[];
}

export interface SkippedEvent {
  readonly originalId: string;
  readonly reason: 'hash_mismatch';
}

export interface RestorePlan {
  readonly world: NewWorld;
  readonly layout: StoredPositions;
  readonly scenarios: readonly NewScenario[];
  readonly results: readonly StoredScenarioResult[];
  readonly reports: readonly StoredReport[];
  readonly events: readonly PlannedEvent[];
  readonly skippedEvents: readonly SkippedEvent[];
}

export interface PlanOptions {
  /** The name of the new world. Defaults to the name in the file. */
  readonly name?: string;
}

export function planRestore(
  file: BackupFile,
  integrity: BackupIntegrity,
  newId: () => string,
  options: PlanOptions = {},
): Result<RestorePlan, ValidationError> {
  const worldId = newId();
  const used = new Set<string>([worldId]);
  const fresh = (): string => {
    const id = newId();
    if (used.has(id)) throw new Error('newId repeated an id');
    used.add(id);
    return id;
  };
  try {
    const scenarioIds = new Map(file.scenarios.map((s) => [s.id, fresh()] as const));
    const resultIds = new Map(file.scenarioResults.map((r) => [r.id, fresh()] as const));
    const link = (map: ReadonlyMap<string, string>, id: string): string => {
      const v = map.get(id);
      if (v === undefined) throw new Error('unlinked');
      return v;
    };
    const bad = new Set(integrity.eventHashMismatches);
    const events: PlannedEvent[] = [];
    const skippedEvents: SkippedEvent[] = [];
    for (const e of file.provenance) {
      if (bad.has(e.id)) {
        skippedEvents.push({ originalId: e.id, reason: 'hash_mismatch' });
        continue;
      }
      events.push({
        originalId: e.id,
        event: {
          id: fresh(),
          type: e.eventType,
          worldId,
          ...(e.entityKey === undefined ? {} : { entityKey: e.entityKey }),
          schemaVersion: 1,
          canonicalJson: e.canonicalJson,
          salt: e.salt,
          eventHash: e.eventHash,
        },
        transactions: e.transactions.map((t) => ({
          ...t,
          id: fresh(),
          receipt: 'pending',
          restored: true,
        })),
        verifications: e.verifications.map((c) => ({ ...c, id: fresh(), restored: true })),
      });
    }
    return ok({
      world: {
        id: worldId,
        name: options.name ?? file.world.name,
        ...(file.world.description === undefined ? {} : { description: file.world.description }),
        sourceLabel: file.world.sourceLabel,
        isSynthetic: file.world.isSynthetic,
        schemaVersion: 1,
        flowTypes: [...file.world.flowTypes],
        entities: file.entities,
        relationships: file.relationships,
        datasetHash: integrity.datasetHash.recomputed,
      },
      layout: file.layout.positions,
      scenarios: file.scenarios.map((s) => ({
        id: link(scenarioIds, s.id),
        worldId,
        name: s.name,
        changes: s.changes,
        flowTypes: s.flowTypes,
      })),
      results: file.scenarioResults.map((r) => ({
        id: link(resultIds, r.id),
        worldId,
        scenarioId: link(scenarioIds, r.scenarioId),
        datasetHash: r.datasetHash,
        computedAt: r.computedAt,
        result: r.result,
      })),
      reports: file.reports.map((r) => ({
        id: fresh(),
        worldId,
        scenarioResultId: link(resultIds, r.scenarioResultId),
        createdAt: r.createdAt,
        report: r.report,
      })),
      events,
      skippedEvents,
    });
  } catch {
    return err(validation([{ field: '(file)', issue: 'not_restorable' }]));
  }
}
