/**
 * Restore (R-18.3, R-18.4, design 11.2 as amended by 16.1 and 16.8). Reading a file is pure apart
 * from the injected SHA-256, Keccak-256 and gzip reader. Writing goes through the repositories of
 * the signed-in user only, so there is no path that restores without a session: the repositories
 * exist only for one.
 *
 * Restore always creates a new world with new ids. It never updates or deletes anything that was
 * there before. If a write fails part way, only what this restore created (its new world and new
 * events) is removed again.
 */
import {
  checkBackupIntegrity,
  planRestore,
  type BackupFile,
  type BackupIntegrity,
  type RestorePlan,
  type Sha256,
} from '../../core/backup';
import { parseBackup } from '../../core/backup/validate';
import type { Keccak256 } from '../../core/events';
import type { World } from '../../core/model/types';
import { err, ok, type AppError, type Result, type ValidationError } from '../../core/result';
import type { ProvenanceRepository, RepositorySet } from '../repositories';
import type { BackupCounts } from './prepareBackup';

export interface RestoreReadDeps {
  readonly sha256: Sha256;
  /** Loads Keccak-256 on first use (the chain library is a lazy chunk). */
  readonly keccak256: () => Promise<Keccak256>;
  /** Bytes (gzip or plain) to JSON text, with the size limits. */
  readonly readText: (bytes: Uint8Array) => Promise<Result<string, ValidationError>>;
}

export interface BackupPreview {
  readonly file: BackupFile;
  readonly integrity: BackupIntegrity;
  readonly counts: BackupCounts;
  /** Provenance records that can be restored (their hash matches). */
  readonly restorableEvents: number;
}

export function countsOf(file: BackupFile): BackupCounts {
  return {
    entities: file.entities.length,
    relationships: file.relationships.length,
    scenarios: file.scenarios.length,
    results: file.scenarioResults.length,
    reports: file.reports.length,
    events: file.provenance.length,
    transactions: file.provenance.reduce((n, e) => n + e.transactions.length, 0),
    checks: file.provenance.reduce((n, e) => n + e.verifications.length, 0),
    positions: Object.keys(file.layout.positions).length,
  };
}

/**
 * Reads, validates (format, schema, size, checksum, links) and recomputes hashes. Nothing is
 * written. A file that fails validation is an error; hash differences are reported in
 * `integrity`, to be shown as warnings in the preview.
 */
export async function inspectBackup(
  bytes: Uint8Array,
  deps: RestoreReadDeps,
): Promise<Result<BackupPreview, ValidationError>> {
  const text = await deps.readText(bytes);
  if (!text.ok) return text;
  const parsed = await parseBackup(text.value, deps.sha256);
  if (!parsed.ok) return parsed;
  let keccak: Keccak256;
  try {
    keccak = await deps.keccak256();
  } catch {
    return err({
      kind: 'validation',
      issues: [{ field: '(file)', issue: 'hash_unavailable' }],
      message: 'The hashes in the file could not be checked.',
    });
  }
  const integrity = checkBackupIntegrity(parsed.value, keccak);
  if (!integrity.ok) return integrity;
  return ok({
    file: parsed.value,
    integrity: integrity.value,
    counts: countsOf(parsed.value),
    restorableEvents: parsed.value.provenance.length - integrity.value.eventHashMismatches.length,
  });
}

/**
 * Event hashes the user already holds (the unique constraint is per user and hash). A record whose
 * hash is already stored is not copied again. `null` when the list cannot be read.
 */
export async function existingEventHashes(
  repository: ProvenanceRepository,
): Promise<ReadonlySet<string> | null> {
  try {
    const list = await repository.listEvents();
    return list.ok ? new Set(list.value.events.map((e) => e.eventHash)) : null;
  } catch {
    return null;
  }
}

export type SkipReason = 'hash_mismatch' | 'already_in_account';

export interface RestoreOutcome {
  readonly world: World;
  readonly counts: {
    readonly scenarios: number;
    readonly results: number;
    readonly reports: number;
    readonly events: number;
    readonly transactions: number;
    readonly checks: number;
  };
  readonly skipped: readonly { readonly originalId: string; readonly reason: SkipReason }[];
}

export interface RestoreFailure {
  readonly stage: 'world' | 'scenarios' | 'results' | 'reports' | 'layout' | 'events';
  readonly error: AppError;
  /** Whether everything this restore had created was removed again. */
  readonly rolledBack: boolean;
}

export async function runRestore(
  repos: RepositorySet,
  plan: RestorePlan,
): Promise<Result<RestoreOutcome, RestoreFailure>> {
  const createdEvents: string[] = [];
  let worldCreated = false;
  const fail = async (
    stage: RestoreFailure['stage'],
    error: AppError,
  ): Promise<Result<never, RestoreFailure>> => {
    let rolledBack = true;
    // Only ids this restore generated are touched. Events first, because deleting a world keeps
    // its events.
    for (const id of createdEvents) {
      const r = await repos.provenance.deleteEvent(id).catch(() => null);
      if (!r?.ok) rolledBack = false;
    }
    if (worldCreated) {
      const r = await repos.worlds.deleteWorld(plan.world.id).catch(() => null);
      if (!r?.ok) rolledBack = false;
    }
    return err({ stage, error, rolledBack });
  };

  const world = await repos.worlds.createWorld(plan.world).catch(() => null);
  if (!world) return fail('world', { kind: 'unavailable', message: 'Could not save the world.' });
  if (!world.ok) return fail('world', world.error);
  worldCreated = true;

  for (const s of plan.scenarios) {
    const r = await repos.scenarios.createScenario(s);
    if (!r.ok) return fail('scenarios', r.error);
  }
  for (const s of plan.results) {
    const r = await repos.results.saveResult(s);
    if (!r.ok) return fail('results', r.error);
  }
  for (const s of plan.reports) {
    const r = await repos.reports.saveReport(s);
    if (!r.ok) return fail('reports', r.error);
  }
  if (Object.keys(plan.layout).length > 0) {
    const r = await repos.layouts.applyLayout(plan.world.id, plan.layout, 0);
    if (!r.ok) return fail('layout', r.error);
  }

  const skipped: { originalId: string; reason: SkipReason }[] = plan.skippedEvents.map((s) => ({
    originalId: s.originalId,
    reason: s.reason,
  }));
  let events = 0;
  let transactions = 0;
  let checks = 0;
  for (const planned of plan.events) {
    const appended = await repos.provenance.appendEvent(planned.event);
    if (!appended.ok) {
      if (appended.error.kind === 'conflict' && appended.error.reason === 'already_exists') {
        skipped.push({ originalId: planned.originalId, reason: 'already_in_account' });
        continue;
      }
      return fail('events', appended.error);
    }
    createdEvents.push(planned.event.id);
    events += 1;
    for (const tx of planned.transactions) {
      const r = await repos.provenance.addTransaction(planned.event.id, tx);
      if (!r.ok) return fail('events', r.error);
      transactions += 1;
    }
    for (const check of planned.verifications) {
      const r = await repos.provenance.addVerification(planned.event.id, check);
      if (!r.ok) return fail('events', r.error);
      checks += 1;
    }
  }
  return ok({
    world: world.value,
    counts: {
      scenarios: plan.scenarios.length,
      results: plan.results.length,
      reports: plan.reports.length,
      events,
      transactions,
      checks,
    },
    skipped,
  });
}

export { planRestore };
