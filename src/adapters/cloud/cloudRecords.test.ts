import { describe, expect, it } from 'vitest';
import { mergeMoves, writeWithRebase } from '../../core/layout';
import { jsonbTextBytes } from '../../core/model/jsonSize';
import type { StoredLayout, StoredPositions } from '../../core/model/types';
import type { AppError, Result } from '../../core/result';
import { OTHER_USER, TEST_USER, createFakeCloud } from '../../testing/fakeCloud';
import { NETWORK_FAILURE, createFakeSupabase } from '../../testing/fakeSupabase';
import {
  makeScenario,
  makeStoredReport,
  makeStoredResult,
  makeWorld,
} from '../../testing/repository-contract';

const W1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const R1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const result = (over = {}) => makeStoredResult({ id: R1, worldId: W1, scenarioId: S1, ...over });
const report = (over = {}) =>
  makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1, ...over });

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.kind}`);
  return r.value;
}
function error<T>(r: Result<T>): AppError {
  if (r.ok) throw new Error('expected an error');
  return r.error;
}

async function setup() {
  const cloud = createFakeCloud();
  value(await cloud.repos.worlds.createWorld(makeWorld({ id: W1 })));
  value(await cloud.repos.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
  return cloud;
}

describe('cloud result and report repositories', () => {
  it('stores the result under the right columns and reads it back after jsonb normalisation', async () => {
    const { repos, backend } = await setup();
    // Key order and nesting survive; jsonb stores shorter keys first, so equality is by value.
    const input = result({
      result: { format: 1, zzz: [1, 2], a: { y: 1, x: 2 }, nested: { b: [] } },
    });
    value(await repos.results.saveResult(input));
    const rows = backend.rows('scenario_results');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: R1,
      scenario_id: S1,
      world_id: W1,
      user_id: TEST_USER,
      dataset_hash: input.datasetHash,
    });
    expect(value(await repos.results.getResult(R1))).toEqual(input);
  });

  it('does not show or accept records across users', async () => {
    const backend = createFakeSupabase();
    const a = createFakeCloud({ backend, userId: TEST_USER });
    const b = createFakeCloud({ backend, userId: OTHER_USER });
    value(await a.repos.worlds.createWorld(makeWorld({ id: W1 })));
    value(await a.repos.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(await a.repos.results.saveResult(result()));
    value(await a.repos.reports.saveReport(report()));
    expect(error(await b.repos.results.getResult(R1)).kind).toBe('not_found');
    expect(error(await b.repos.results.listResults(S1)).kind).toBe('not_found');
    expect(error(await b.repos.reports.getReport(P1)).kind).toBe('not_found');
    expect(error(await b.repos.reports.listReports(W1)).kind).toBe('not_found');
    expect(
      error(
        await b.repos.results.saveResult(result({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' })),
      ).kind,
    ).toBe('not_found');
    expect(backend.rows('scenario_results')).toHaveLength(1);
  });

  it('refuses a result larger than 1 MiB as jsonb text before any request, and stores nothing', async () => {
    const { repos, backend } = await setup();
    backend.clearCalls();
    // 1,048,000 bytes of text plus the jsonb separators stay under the limit...
    value(
      await repos.results.saveResult(result({ result: { format: 1, s: 'x'.repeat(1000000) } })),
    );
    // ...and one more byte past the limit is refused.
    const e = error(
      await repos.results.saveResult(
        result({
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          result: { format: 1, s: 'x'.repeat(1048576) },
        }),
      ),
    );
    expect(e.kind).toBe('validation');
    expect(backend.rows('scenario_results')).toHaveLength(1);
    expect(backend.calls.filter((c) => c.operation === 'insert')).toHaveLength(1);
  });

  it('accepts a result exactly at the jsonb size limit', async () => {
    const { repos } = await setup();
    const overhead = jsonbTextBytes({ format: 1, s: '' });
    const atLimit = result({ result: { format: 1, s: 'x'.repeat(1048576 - overhead) } });
    expect(jsonbTextBytes(atLimit.result)).toBe(1048576);
    expect(value(await repos.results.saveResult(atLimit)).result).toEqual(atLimit.result);
    const over = result({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      result: { format: 1, s: 'x'.repeat(1048576 - overhead + 1) },
    });
    expect(error(await repos.results.saveResult(over)).kind).toBe('validation');
  });

  it('treats a lost response as success on retry and never overwrites different content', async () => {
    const { repos, backend } = await setup();
    backend.failNext({
      table: 'scenario_results',
      operation: 'insert',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    expect(error(await repos.results.saveResult(result())).kind).not.toBe('validation');
    expect(backend.rows('scenario_results')).toHaveLength(1);
    expect(value(await repos.results.saveResult(result()))).toEqual(result());
    expect(
      error(await repos.results.saveResult(result({ result: { format: 1, x: 2 } }))).kind,
    ).toBe('integrity');
    expect(value(await repos.results.getResult(R1))).toEqual(result());
  });

  it('reports a stored row that fails validation as an integrity error on a single read', async () => {
    const { repos, backend } = await setup();
    value(await repos.results.saveResult(result()));
    value(await repos.reports.saveReport(report()));
    backend.tamper(
      'scenario_results',
      () => true,
      (r) => ({ ...r, result: { format: 9 } }),
    );
    expect(error(await repos.results.getResult(R1))).toMatchObject({
      kind: 'integrity',
      resource: 'scenario_result',
    });
    backend.tamper(
      'impact_reports',
      () => true,
      (r) => ({ ...r, report: { nope: 1 } }),
    );
    expect(error(await repos.reports.getReport(P1)).kind).toBe('integrity');
  });

  it('skips and flags rows that fail validation in a list, with a null id when there is no UUID', async () => {
    const { repos, backend } = await setup();
    value(await repos.results.saveResult(result()));
    value(await repos.reports.saveReport(report()));
    backend.tamper(
      'scenario_results',
      () => true,
      (r) => ({ ...r, result: { format: 9 } }),
    );
    backend.tamper(
      'impact_reports',
      () => true,
      (r) => ({ ...r, report: { nope: 1 } }),
    );
    expect(value(await repos.results.listResults(S1))).toEqual({
      results: [],
      failed: [{ id: R1, reason: 'invalid_record' }],
    });
    expect(value(await repos.reports.listReports(W1))).toEqual({
      reports: [],
      failed: [{ id: P1, reason: 'invalid_record' }],
    });
    backend.tamper(
      'scenario_results',
      () => true,
      (r) => ({ ...r, id: 'SECRET-not-a-uuid' }),
    );
    backend.tamper(
      'impact_reports',
      () => true,
      (r) => ({ ...r, id: 'SECRET-not-a-uuid' }),
    );
    const results = value(await repos.results.listResults(S1));
    const reports = value(await repos.reports.listReports(W1));
    expect(results.failed).toEqual([{ id: null, reason: 'invalid_record' }]);
    expect(reports.failed).toEqual([{ id: null, reason: 'invalid_record' }]);
    expect(JSON.stringify([results, reports])).not.toContain('SECRET');
  });

  it('cascades results and reports when the scenario is deleted', async () => {
    const { repos, backend } = await setup();
    value(await repos.results.saveResult(result()));
    value(await repos.reports.saveReport(report()));
    value(await repos.scenarios.deleteScenario(S1));
    expect(backend.rows('scenario_results')).toHaveLength(0);
    expect(backend.rows('impact_reports')).toHaveLength(0);
  });

  it('keeps a stored scenario revision independent of its results', async () => {
    const { repos } = await setup();
    value(await repos.results.saveResult(result()));
    const updated = value(await repos.scenarios.updateScenario(S1, { name: 'Renamed' }, 1));
    expect(updated.revision).toBe(2);
    expect(value(await repos.results.listResults(S1)).results).toHaveLength(1);
  });
});

describe('layout, two simulated clients on the fake project', () => {
  const E = (k: string) => k;
  async function twoClients() {
    const backend = createFakeSupabase();
    const one = createFakeCloud({ backend });
    const two = createFakeCloud({ backend });
    value(await one.repos.worlds.createWorld(makeWorld({ id: W1 })));
    return { one: one.repos, two: two.repos, backend };
  }

  /** The rebase loop over a repository, the way the app uses it. */
  const save = (
    repos: Awaited<ReturnType<typeof twoClients>>['one'],
    moves: StoredPositions,
    baseRevision: number,
  ) =>
    writeWithRebase<AppError>(baseRevision, {
      read: () => repos.layouts.getLayout(W1),
      write: async (revision) => {
        const r = await repos.layouts.applyLayout(W1, moves, revision);
        if (r.ok) return r;
        return r.error.kind === 'conflict' && r.error.reason === 'revision_mismatch'
          ? { ok: false, stale: true }
          : { ok: false, stale: false, error: r.error };
      },
    });

  it('keeps both moves when the clients moved different nodes from the same base', async () => {
    const { one, two } = await twoClients();
    value(await one.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    // Both clients last saw revision 1.
    expect(await save(one, { b: [2, 2] }, 1)).toMatchObject({ kind: 'saved', attempts: 1 });
    expect(await save(two, { c: [3, 3] }, 1)).toMatchObject({ kind: 'saved', attempts: 2 });
    const stored = value(await one.layouts.getLayout(W1));
    expect(stored.positions).toEqual({ a: [1, 1], b: [2, 2], c: [3, 3] });
    expect(stored.revision).toBe(3);
  });

  it('lets the later accepted write win for the same node and keeps the earlier one as previous', async () => {
    const { one, two } = await twoClients();
    value(await one.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    await save(one, { a: [5, 5] }, 1);
    await save(two, { a: [9, 9] }, 1);
    const stored = value(await two.layouts.getLayout(W1));
    expect(stored.positions).toEqual({ a: [9, 9] });
    expect(stored.previous?.positions).toEqual({ a: [5, 5] });
    // The earlier value is recoverable once.
    const restored = value(await one.layouts.restorePreviousLayout(W1, stored.revision));
    expect(restored.positions).toEqual({ a: [5, 5] });
  });

  it('reports "changed elsewhere" after 3 stale attempts and writes nothing', async () => {
    const { one, two, backend } = await twoClients();
    value(await one.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    let n = 0;
    const out = await writeWithRebase<AppError>(1, {
      read: () => one.layouts.getLayout(W1),
      write: async (revision) => {
        // Another client saves just before every attempt of this one.
        n += 1;
        const cur = value(await two.layouts.getLayout(W1));
        value(await two.layouts.applyLayout(W1, { c: [n, n] }, cur.revision));
        const r = await one.layouts.applyLayout(W1, { b: [2, 2] }, revision);
        if (r.ok) return r;
        return { ok: false, stale: true };
      },
    });
    expect(out).toEqual({ kind: 'changed_elsewhere', attempts: 3 });
    const stored = value(await one.layouts.getLayout(W1));
    expect(stored.positions.b).toBeUndefined();
    expect(stored.positions).toEqual({ a: [1, 1], c: [3, 3] });
    expect(backend.rows('world_layouts')).toHaveLength(1);
  });

  it('applies the layout_versioning trigger to a restore', async () => {
    const { one } = await twoClients();
    value(await one.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    value(await one.layouts.applyLayout(W1, { a: [2, 2] }, 1));
    const restored = value(await one.layouts.restorePreviousLayout(W1, 2));
    const expected: StoredLayout = {
      worldId: W1,
      positions: mergeMoves({}, { a: [1, 1] }),
      revision: 3,
      previous: { positions: { a: [2, 2] }, revision: 2 },
    };
    expect(restored).toEqual(expected);
    expect(E('x')).toBe('x');
  });
});
