/**
 * Saving and reopening scenarios, results and reports (R-6.9, R-7.5, design 16.7).
 *
 * - `saveScenario` stores the scenario and, when it fits, its computed result. A result that is
 *   over the 1 MiB limit (or cannot be stored for lack of a dataset hash) is not stored: the
 *   scenario alone is saved and the outcome says why, because the result can always be computed
 *   again (R-6.9 AC1).
 * - `reopenScenario` computes the scenario again from its disrupted set and options and compares
 *   the new result with the stored one. A difference is a data problem, reported as such.
 * - `saveReport` stores a built report against a stored result.
 *
 * Pure orchestration: ids and the clock are injected, nothing here reads either.
 */
import { buildGraph } from '../../core/graph';
import type { Scenario, StoredReport, StoredScenarioResult, World } from '../../core/model/types';
import {
  decodeReport,
  decodeScenarioResult,
  encodeReport,
  encodeScenarioResult,
} from '../../core/records';
import type { ImpactReport } from '../../core/report';
import { err, ok, type AppError, type Result } from '../../core/result';
import { computeScenarioResult, type ScenarioResult } from '../../core/simulation';
import type { RepositorySet } from '../repositories';

export interface SaveDeps {
  readonly newId: () => string;
  /** Epoch milliseconds. */
  readonly now: () => number;
}

/** Why a result was not stored next to its scenario. */
export type ResultNote = 'too_large' | 'no_dataset_hash' | 'store_failed';

export const RESULT_NOTE_MESSAGES: Readonly<Record<ResultNote, string>> = {
  too_large:
    'The scenario was saved. Its result is larger than the storage limit, so it was not stored. Open the scenario to compute it again.',
  no_dataset_hash:
    'The scenario was saved. This world has no dataset fingerprint, so its result was not stored. Open the scenario to compute it again.',
  store_failed:
    'The scenario was saved, but its result could not be stored. Open the scenario to compute it again.',
};

export interface SavedScenario {
  readonly scenario: Scenario;
  /** The stored result, or null when only the scenario was stored. */
  readonly result: StoredScenarioResult | null;
  readonly note: ResultNote | null;
}

export interface SaveScenarioInput {
  readonly world: World;
  readonly name: string;
  /** Valid, distinct disrupted entity keys, as the run holds them. */
  readonly disrupted: readonly string[];
  readonly flowTypes: readonly string[];
  readonly result: ScenarioResult;
}

export async function saveScenario(
  repos: Pick<RepositorySet, 'scenarios' | 'results'>,
  input: SaveScenarioInput,
  deps: SaveDeps,
): Promise<Result<SavedScenario>> {
  const { world } = input;
  const created = await repos.scenarios.createScenario({
    id: deps.newId(),
    worldId: world.id,
    name: input.name,
    changes: input.disrupted.map((entityKey) => ({
      kind: 'set_state' as const,
      entityKey,
      state: 'offline' as const,
    })),
    flowTypes: [...input.flowTypes],
  });
  if (!created.ok) return created;
  const scenario = created.value;

  if (world.datasetHash === undefined) {
    return ok({ scenario, result: null, note: 'no_dataset_hash' });
  }
  const json = encodeScenarioResult(input.result);
  if (!json.ok) {
    const tooLarge = json.error.issues.some((i) => i.issue === 'too_large');
    return ok({ scenario, result: null, note: tooLarge ? 'too_large' : 'store_failed' });
  }
  const stored = await repos.results.saveResult({
    id: deps.newId(),
    worldId: world.id,
    scenarioId: scenario.id,
    datasetHash: world.datasetHash,
    computedAt: deps.now(),
    result: json.value,
  });
  if (!stored.ok) return ok({ scenario, result: null, note: 'store_failed' });
  return ok({ scenario, result: stored.value, note: null });
}

export interface ReopenedScenario {
  readonly scenario: Scenario;
  /** Valid disrupted keys of the scenario, sorted. */
  readonly disrupted: readonly string[];
  readonly flowTypes: readonly string[];
  /** Computed again from the world. */
  readonly result: ScenarioResult;
  /**
   * `match`: equals the newest stored result. `none`: nothing stored to compare with.
   * `mismatch`: a stored result exists and differs, or cannot be read. That is a data problem.
   */
  readonly comparison: 'match' | 'none' | 'mismatch';
  /** The newest stored result, when there is one. */
  readonly stored: StoredScenarioResult | null;
  /** Stored results of this scenario that could not be read (skipped, never compared). */
  readonly unreadable: number;
}

export type ReopenError = AppError | { readonly kind: 'invalid_graph'; readonly message: string };

const canonical = (r: ScenarioResult): string | null => {
  const json = encodeScenarioResult(r);
  return json.ok ? JSON.stringify(json.value) : null;
};

export async function reopenScenario(
  repos: Pick<RepositorySet, 'results'>,
  world: World,
  scenario: Scenario,
): Promise<Result<ReopenedScenario, ReopenError>> {
  const built = buildGraph(world);
  if (!built.ok) {
    return err({ kind: 'invalid_graph', message: 'This world is not a valid graph.' });
  }
  const result = computeScenarioResult(
    built.value.index,
    scenario.changes.map((c) => c.entityKey),
    scenario.flowTypes,
  );
  const list = await repos.results.listResults(scenario.id);
  if (!list.ok) return list;
  const newest = list.value.results[list.value.results.length - 1] ?? null;
  let comparison: ReopenedScenario['comparison'] = 'none';
  if (newest) {
    const decoded = decodeScenarioResult(newest.result);
    const now = canonical(result);
    const then = decoded.ok ? canonical(decoded.value) : null;
    comparison = now !== null && now === then ? 'match' : 'mismatch';
  }
  return ok({
    scenario,
    disrupted: result.propagation.disrupted,
    flowTypes: scenario.flowTypes,
    result,
    comparison,
    stored: newest,
    unreadable: list.value.failed.length,
  });
}

export type ReportNote = 'too_large' | 'store_failed';

export const REPORT_NOTE_MESSAGES: Readonly<Record<ReportNote, string>> = {
  too_large: 'This report is larger than the storage limit, so it was not saved.',
  store_failed: 'The report could not be saved.',
};

export type SaveReportOutcome =
  | { readonly saved: true; readonly report: StoredReport }
  | { readonly saved: false; readonly note: ReportNote; readonly error?: AppError };

export async function saveReport(
  repos: Pick<RepositorySet, 'reports'>,
  input: {
    readonly world: World;
    readonly scenarioResultId: string;
    readonly report: ImpactReport;
  },
  deps: SaveDeps,
): Promise<SaveReportOutcome> {
  const json = encodeReport(input.report);
  if (!json.ok) {
    const tooLarge = json.error.issues.some((i) => i.issue === 'too_large');
    return { saved: false, note: tooLarge ? 'too_large' : 'store_failed' };
  }
  const stored = await repos.reports.saveReport({
    id: deps.newId(),
    worldId: input.world.id,
    scenarioResultId: input.scenarioResultId,
    createdAt: deps.now(),
    report: json.value,
  });
  return stored.ok
    ? { saved: true, report: stored.value }
    : { saved: false, note: 'store_failed', error: stored.error };
}

/** Reads a stored report back as the in-memory report. A stored body that fails to decode is a data problem. */
export function openStoredReport(stored: StoredReport): Result<ImpactReport> {
  const decoded = decodeReport(stored.report);
  return decoded.ok
    ? ok(decoded.value)
    : err({
        kind: 'integrity',
        resource: 'impact_report',
        id: stored.id,
        message: 'Stored data failed an integrity check.',
      });
}
