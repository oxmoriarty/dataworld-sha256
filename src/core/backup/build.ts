/**
 * Backup builder (R-18.1, design 11.1 as amended by 16.8). Pure: the clock, the app version and
 * SHA-256 come from the caller.
 *
 * - `worldId` is not written into scenarios, results, reports or events; `sourceFiles` is never
 *   written; every transaction and check keeps every field the model validators know.
 * - Layout positions are rounded to whole numbers. The checksum uses canonical JSON, which has
 *   no fractions, and a stored node position is a flow coordinate in pixels. The rounding is the
 *   only place where the file differs from the stored values (see `roundPositions`).
 * - The result is read back through `validateBackup` before it is returned, so the builder can
 *   never hand out a file that the importer refuses.
 */
import type {
  AnchorTx,
  ProvenanceEvent,
  Scenario,
  StoredPositions,
  StoredReport,
  StoredScenarioResult,
  VerificationCheck,
  World,
} from '../model/types';
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError } from '../result/errors';
import { computeChecksum } from './checksum';
import { MAX_ISSUES } from './limits';
import { parseBackup } from './validate';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  type BackupBody,
  type BackupEvent,
  type BackupFile,
  type BackupPositions,
  type Sha256,
} from './types';

export interface BackupInput {
  /** The build label, for example from `src/app/appVersion.ts`. */
  readonly appVersion: string;
  /** Epoch milliseconds of the export. */
  readonly exportedAt: number;
  readonly world: World;
  /** Stored manual positions of the world (empty when none). */
  readonly layout: StoredPositions;
  readonly scenarios: readonly Scenario[];
  readonly results: readonly StoredScenarioResult[];
  readonly reports: readonly StoredReport[];
  /** The events of this world, each with its transactions and verification checks. */
  readonly events: readonly ProvenanceEvent[];
}

/**
 * Rounds every coordinate to the nearest whole number (`-0` becomes `0`). A coordinate that is
 * not a finite number of safe size is left as it is, so validation names it.
 */
export function roundPositions(positions: StoredPositions): BackupPositions {
  const out = Object.create(null) as Record<string, readonly [number, number]>;
  for (const key of Object.keys(positions)) {
    const p = positions[key];
    if (!p) continue;
    const round = (n: number): number => (Number.isFinite(n) ? Math.round(n) + 0 : n);
    Object.defineProperty(out, key, {
      value: [round(p[0]), round(p[1])] as const,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out;
}

function fact<T extends AnchorTx | VerificationCheck>(f: T): T {
  return { ...f };
}

function eventOf(e: ProvenanceEvent): BackupEvent {
  return {
    id: e.id,
    eventType: e.type,
    ...(e.entityKey === undefined ? {} : { entityKey: e.entityKey }),
    schemaVersion: 1,
    canonicalJson: e.canonicalJson,
    salt: e.salt,
    eventHash: e.eventHash,
    createdAt: e.createdAt,
    transactions: e.transactions.map(fact),
    verifications: e.verifications.map(fact),
  };
}

export async function buildBackup(
  input: BackupInput,
  sha256: Sha256,
): Promise<Result<BackupFile, ValidationError>> {
  const { world } = input;
  const body: BackupBody = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: input.exportedAt,
    appVersion: input.appVersion,
    world: {
      name: world.name,
      ...(world.description === undefined ? {} : { description: world.description }),
      sourceLabel: world.sourceLabel,
      isSynthetic: world.isSynthetic,
      flowTypes: [...world.flowTypes],
      ...(world.datasetHash === undefined ? {} : { datasetHash: world.datasetHash }),
      schemaVersion: 1,
    },
    entities: world.entities,
    relationships: world.relationships,
    layout: { positions: roundPositions(input.layout) },
    scenarios: input.scenarios.map((s) => ({
      id: s.id,
      name: s.name,
      changes: s.changes.map((c) => ({ kind: c.kind, entityKey: c.entityKey, state: c.state })),
      flowTypes: [...s.flowTypes],
    })),
    scenarioResults: input.results.map((r) => ({
      id: r.id,
      scenarioId: r.scenarioId,
      datasetHash: r.datasetHash,
      computedAt: r.computedAt,
      result: r.result,
    })),
    reports: input.reports.map((r) => ({
      id: r.id,
      scenarioResultId: r.scenarioResultId,
      createdAt: r.createdAt,
      report: r.report,
    })),
    provenance: input.events.map(eventOf),
  };
  // A coordinate that cannot be written as a safe integer is named per node. Without this check
  // the canonical JSON would refuse the whole body and the user would see a generic failure.
  const outOfRange = Object.keys(body.layout.positions)
    .filter((key) => !(body.layout.positions[key] ?? []).every((n) => Number.isSafeInteger(n)))
    .map((key) => ({ field: `layout.positions[${key}]`, issue: 'out_of_range' }));
  if (outOfRange.length > 0) return err(validation(outOfRange.slice(0, MAX_ISSUES)));
  let checksum: string;
  try {
    checksum = await computeChecksum(body, sha256);
  } catch {
    return err(validation([{ field: 'checksum', issue: 'not_computable' }]));
  }
  // Read the text back with the importer's own parser: what is returned is what a file reader
  // would get, and a text the importer refuses (for example a `__proto__` key) is refused here.
  const checked = await parseBackup(backupToJson({ ...body, checksum }), sha256);
  return checked.ok ? ok(checked.value) : checked;
}

/** The file text. Members are written in the order of the format; no whitespace. */
export function backupToJson(file: BackupFile): string {
  return JSON.stringify(file);
}
