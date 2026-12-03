import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../core/graph';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { createFakeCloud } from '../../testing/fakeCloud';
import {
  createAttributes,
  type Entity,
  type NewWorld,
  type Relationship,
  type World,
} from '../../core/model';
import { encodeScenarioResult } from '../../core/records';
import { buildReport } from '../../core/report';
import { computeScenarioResult, type ScenarioResult } from '../../core/simulation';
import type { RepositorySet } from '../repositories';
import {
  openStoredReport,
  reopenScenario,
  saveReport,
  saveScenario,
  type SaveDeps,
} from './savedScenarios';

const HASH = `0x${'a'.repeat(64)}` as const;
const ent = (key: string, type: string): Entity => ({
  key,
  type,
  typeLabel: type,
  name: `Name ${key}`,
  attributes: createAttributes({}),
});
const rel = (i: number, s: string, d: string): Relationship => ({
  key: `r${String(i)}`,
  type: 'flow',
  typeLabel: 'flow',
  source: s,
  destination: d,
  attributes: createAttributes({}),
});
const WORLD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const world = (over: Partial<World> = {}): World => ({
  id: WORLD_ID,
  name: 'W',
  sourceLabel: 'T',
  isSynthetic: false,
  schemaVersion: 1,
  flowTypes: ['flow'],
  entities: [ent('a', 'x'), ent('b', 'y'), ent('c', 'y'), ent('d', 'z')],
  relationships: [rel(0, 'a', 'b'), rel(1, 'b', 'd'), rel(2, 'a', 'c'), rel(3, 'c', 'd')],
  datasetHash: HASH,
  createdAt: 0,
  revision: 1,
  ...over,
});

function deps(): SaveDeps {
  let n = 0;
  return {
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    now: () => 1_700_000_000_000 + n,
  };
}

function compute(w: World, disrupted: string[]): ScenarioResult {
  const built = buildGraph(w);
  if (!built.ok) throw new Error('bad graph');
  return computeScenarioResult(built.value.index, disrupted, w.flowTypes);
}

/** The set and the world as stored: a cloud world carries the hash the repository computed. */
async function repos(
  kind: 'memory' | 'cloud',
  w: World,
): Promise<{ set: RepositorySet; stored: World }> {
  const set = kind === 'memory' ? createInMemoryRepositories() : createFakeCloud().repos;
  const input = { ...w } as { -readonly [K in keyof World]?: World[K] };
  delete input.createdAt;
  delete input.revision;
  if (kind === 'cloud') delete input.datasetHash;
  const created = await set.worlds.createWorld(input as NewWorld);
  if (!created.ok) throw new Error('world');
  return { set, stored: created.value };
}

describe.each(['memory', 'cloud'] as const)('saved scenarios on %s repositories', (kind) => {
  it('saves a scenario with its result, and reopening recomputes to the stored result', async () => {
    const { set, stored: w } = await repos(kind, world());
    const saved = await saveScenario(
      set,
      {
        world: w,
        name: 'B down',
        disrupted: ['b'],
        flowTypes: ['flow'],
        result: compute(w, ['b']),
      },
      deps(),
    );
    if (!saved.ok) throw new Error(saved.error.kind);
    expect(saved.value.note).toBeNull();
    expect(saved.value.result?.datasetHash).toBe(w.datasetHash);
    expect(saved.value.result?.result.format).toBe(1);

    const listed = await set.scenarios.listScenarios(w.id);
    if (!listed.ok) throw new Error('list');
    const reopened = await reopenScenario(set, w, listed.value[0] as never);
    if (!reopened.ok) throw new Error(reopened.error.kind);
    expect(reopened.value.comparison).toBe('match');
    expect(reopened.value.disrupted).toEqual(['b']);
    expect(reopened.value.result).toEqual(compute(w, ['b']));
  });

  it('stores only the scenario when the result is over the limit, and says why', async () => {
    const { set, stored: w } = await repos(kind, world());
    const base = compute(w, ['b']);
    const huge: ScenarioResult = {
      ...base,
      alternatives: { ...base.alternatives, statement: 'x'.repeat(1048576) },
    };
    const saved = await saveScenario(
      set,
      { world: w, name: 'Big', disrupted: ['b'], flowTypes: ['flow'], result: huge },
      deps(),
    );
    if (!saved.ok) throw new Error(saved.error.kind);
    expect(saved.value.note).toBe('too_large');
    expect(saved.value.result).toBeNull();
    const list = await set.scenarios.listScenarios(w.id);
    expect(list.ok && list.value).toHaveLength(1);
    const results = await set.results.listResults(saved.value.scenario.id);
    expect(results.ok && results.value.results).toEqual([]);
    // Opening it computes the result fresh; there is nothing stored to compare with.
    const reopened = await reopenScenario(set, w, saved.value.scenario);
    expect(reopened.ok && reopened.value.comparison).toBe('none');
  });

  it('reports a stored result that differs from the recomputed one as a mismatch', async () => {
    const { set, stored: w } = await repos(kind, world());
    const d = deps();
    const saved = await saveScenario(
      set,
      { world: w, name: 'x', disrupted: ['b'], flowTypes: ['flow'], result: compute(w, ['b']) },
      d,
    );
    if (!saved.ok) throw new Error('save');
    // A later stored result that does not equal what the scenario computes now.
    const other = encodeScenarioResult(compute(w, ['a']));
    if (!other.ok) throw new Error('encode');
    const added = await set.results.saveResult({
      id: d.newId(),
      worldId: w.id,
      scenarioId: saved.value.scenario.id,
      datasetHash: w.datasetHash ?? HASH,
      computedAt: 2_000_000_000_000,
      result: other.value,
    });
    expect(added.ok).toBe(true);
    const reopened = await reopenScenario(set, w, saved.value.scenario);
    expect(reopened.ok && reopened.value.comparison).toBe('mismatch');
  });

  it('reopens with the count of stored results that could not be read', async () => {
    const { set, stored: w } = await repos(kind, world());
    const run = compute(w, ['b']);
    const saved = await saveScenario(
      set,
      { world: w, name: 'x', disrupted: ['b'], flowTypes: ['flow'], result: run },
      deps(),
    );
    if (!saved.ok) throw new Error('save');
    const real = set.results.listResults.bind(set.results);
    const skipped = { id: null, reason: 'invalid_record' as const };
    set.results.listResults = async (id) => {
      const r = await real(id);
      return r.ok ? { ok: true, value: { results: r.value.results, failed: [skipped] } } : r;
    };
    const reopened = await reopenScenario(set, w, saved.value.scenario);
    expect(reopened.ok && reopened.value.unreadable).toBe(1);
    expect(reopened.ok && reopened.value.comparison).toBe('match');
  });

  it('saves a report against a stored result and reopens it identically', async () => {
    const { set, stored: w } = await repos(kind, world());
    const d = deps();
    const run = compute(w, ['b']);
    const saved = await saveScenario(
      set,
      { world: w, name: 'x', disrupted: ['b'], flowTypes: ['flow'], result: run },
      d,
    );
    if (!saved.ok || !saved.value.result) throw new Error('save');
    const report = buildReport(w, { scenarioId: saved.value.scenario.id, generatedAt: 5 }, run);
    const out = await saveReport(
      set,
      { world: w, scenarioResultId: saved.value.result.id, report },
      d,
    );
    if (!out.saved) throw new Error(out.note);
    const stored = await set.reports.getReport(out.report.id);
    if (!stored.ok) throw new Error('get');
    const opened = openStoredReport(stored.value);
    expect(opened.ok && opened.value).toEqual(report);
  });

  it('refuses a report for a result that is not stored and keeps the message fixed', async () => {
    const { set, stored: w } = await repos(kind, world());
    const run = compute(w, ['b']);
    const report = buildReport(w, { scenarioId: null, generatedAt: 5 }, run);
    const out = await saveReport(
      set,
      { world: w, scenarioResultId: '00000000-0000-4000-8000-0000000000ff', report },
      deps(),
    );
    expect(out).toMatchObject({ saved: false, note: 'store_failed' });
  });

  it('reports a stored report that no longer decodes as an integrity problem', () => {
    const opened = openStoredReport({
      id: 'r',
      worldId: 'w',
      scenarioResultId: 's',
      createdAt: 1,
      report: { format: 1 },
    });
    expect(opened.ok).toBe(false);
  });
});

describe('a world without a dataset hash', () => {
  it('stores only the scenario and says why', async () => {
    const w = world();
    const noHash = { ...w } as { -readonly [K in keyof World]: World[K] };
    delete noHash.datasetHash;
    const { set, stored } = await repos('memory', noHash);
    const saved = await saveScenario(
      set,
      {
        world: stored,
        name: 'x',
        disrupted: ['b'],
        flowTypes: ['flow'],
        result: compute(w, ['b']),
      },
      deps(),
    );
    expect(saved.ok && saved.value.note).toBe('no_dataset_hash');
  });
});
