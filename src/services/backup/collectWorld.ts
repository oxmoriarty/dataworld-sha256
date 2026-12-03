/**
 * Reads everything a backup of one world needs through the repositories (R-18.1, design 11.1).
 *
 * The repositories skip and flag records they cannot read (design 16.6 and 16.11). Those records
 * are never put into the backup as if they were valid: they are returned in `leftOut` so the UI can
 * list them. A read that fails outright (offline, permission, storage) fails the whole collection.
 * A backup with silent gaps would be worse than no backup.
 *
 * Reports that belong to a scenario result that was left out are left out too, so the file keeps
 * its links intact.
 */
import type {
  ProvenanceEvent,
  Scenario,
  StoredReport,
  StoredScenarioResult,
  World,
} from '../../core/model/types';
import { ok, type Result } from '../../core/result';
import type { RepositorySet } from '../repositories';

export type LeftOutKind = 'scenario_result' | 'report' | 'provenance_event';
export type LeftOutReason = 'hash_mismatch' | 'invalid_record' | 'result_left_out';

export interface LeftOutRecord {
  readonly kind: LeftOutKind;
  /** `null` when the record has no readable id. */
  readonly id: string | null;
  readonly reason: LeftOutReason;
}

export interface CollectedWorld {
  readonly world: World;
  readonly layout: Readonly<Record<string, readonly [number, number]>>;
  readonly scenarios: readonly Scenario[];
  readonly results: readonly StoredScenarioResult[];
  readonly reports: readonly StoredReport[];
  readonly events: readonly ProvenanceEvent[];
  readonly leftOut: readonly LeftOutRecord[];
  /** Epoch milliseconds when the data was read. */
  readonly collectedAt: number;
}

export interface CollectOptions {
  /**
   * The bundled sample and "this session only" worlds hold no scenarios, reports or records in the
   * cloud (design 16.2), so a `not_found` on those lists means "none". For any other world it is
   * an error.
   */
  readonly sessionOnly: boolean;
  readonly now: () => number;
}

export async function collectWorld(
  repositories: RepositorySet,
  worldId: string,
  options: CollectOptions,
): Promise<Result<CollectedWorld>> {
  const world = await repositories.worlds.getWorld(worldId);
  if (!world.ok) return world;
  const emptyOk = <T>(r: Result<T>, empty: T): Result<T> =>
    !r.ok && r.error.kind === 'not_found' && options.sessionOnly ? ok(empty) : r;

  const layout = await repositories.layouts.getLayout(worldId);
  if (!layout.ok) return layout;

  const scenarios = emptyOk(await repositories.scenarios.listScenarios(worldId), []);
  if (!scenarios.ok) return scenarios;

  const leftOut: LeftOutRecord[] = [];
  const results: StoredScenarioResult[] = [];
  for (const scenario of scenarios.value) {
    const list = await repositories.results.listResults(scenario.id);
    if (!list.ok) return list;
    results.push(...list.value.results);
    for (const f of list.value.failed) {
      leftOut.push({ kind: 'scenario_result', id: f.id, reason: f.reason });
    }
  }
  const resultIds = new Set(results.map((r) => r.id));

  const reportList = emptyOk(await repositories.reports.listReports(worldId), {
    reports: [],
    failed: [],
  });
  if (!reportList.ok) return reportList;
  const reports: StoredReport[] = [];
  for (const report of reportList.value.reports) {
    if (resultIds.has(report.scenarioResultId)) reports.push(report);
    else leftOut.push({ kind: 'report', id: report.id, reason: 'result_left_out' });
  }
  for (const f of reportList.value.failed) {
    leftOut.push({ kind: 'report', id: f.id, reason: f.reason });
  }

  const eventList = emptyOk(await repositories.provenance.listEvents({ worldId }), {
    events: [],
    failed: [],
  });
  if (!eventList.ok) return eventList;
  for (const f of eventList.value.failed) {
    leftOut.push({ kind: 'provenance_event', id: f.id, reason: f.reason });
  }

  return ok({
    world: world.value,
    layout: layout.value.positions,
    scenarios: scenarios.value,
    results,
    reports,
    events: eventList.value.events,
    leftOut,
    collectedAt: options.now(),
  });
}
