import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../core/graph';
import { createAttributes } from '../../core/model';
import { compareScenario, findAlternatives, propagate } from '../../core/simulation';
import { DISRUPTIONS } from './disruptions';
import type { Entity, Relationship } from '../../core/model';

/** Test-only CSV reader. The sample files contain no quotes or embedded commas. */
function readCsv(file: string): Record<string, string>[] {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
  const cols = (header ?? '').split(',');
  return rows.map((row) => {
    const cells = row.split(',');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}
const slug = (label: string): string => label.toLowerCase().replace(/\s+/g, '_');
const col = (row: Record<string, string>, name: string): string => row[name] ?? '';

const entities: Entity[] = readCsv('entities.csv').map((row) => ({
  key: col(row, 'id'),
  type: slug(col(row, 'type')),
  typeLabel: col(row, 'type'),
  name: col(row, 'name'),
  description: col(row, 'description'),
  attributes: createAttributes({}),
}));
const relationships: Relationship[] = readCsv('relationships.csv').map((row) => ({
  key: col(row, 'relationship id'),
  type: slug(col(row, 'relationship type')),
  typeLabel: col(row, 'relationship type'),
  source: col(row, 'source id'),
  destination: col(row, 'destination id'),
  attributes: createAttributes({}),
}));
// Every sample relationship type moves goods or parts downstream, so all of them are flow types.
const FLOW = [...new Set(relationships.map((r) => r.type))].sort();

const built = buildGraph({ entities, relationships });
if (!built.ok) throw new Error('sample graph is invalid');
const index = built.value.index;
const run = (disabled: string[]) => {
  const p = propagate(index, disabled, FLOW);
  return { p, f: findAlternatives(index, p) };
};

describe('alternatives on the sample dataset', () => {
  it.each(DISRUPTIONS.map((s) => [s.disabled, s] as const))(
    'propagation of %s equals the designed downstream set',
    (_name, s) => {
      const { p } = run([s.disabled]);
      expect(p.affected).toEqual([...s.downstream].sort());
    },
  );

  const noPath = (disabled: string[]): string[] =>
    [...run(disabled).f.retainsUpstreamPath].filter(([, v]) => !v).map(([k]) => k);
  const candidates = (disabled: string, downstream: string): readonly string[] | undefined =>
    run([disabled]).f.substitutes.find((x) => x.downstream === downstream)?.candidates;

  it('every downstream entity keeps a retained path except those only fed through rm-06', () => {
    // Hand-verified: rm-06 is the only supplier of cm-06 and of all three camera suppliers.
    expect(noPath(['rm-06'])).toEqual(['cm-06', 'cs-01', 'cs-02', 'cs-03']);
    for (const d of ['bs-01', 'bs-02', 'ps-03', 'cs-01']) expect(noPath([d]), d).toEqual([]);
  });

  it('starved is by supplier type while a retained path is by reachability', () => {
    // af-02 is starved of battery suppliers when bs-02 is off, yet other suppliers still
    // reach it from a source, so the structural path survives. The two facts differ.
    expect(DISRUPTIONS.find((s) => s.disabled === 'bs-02')?.starved).toEqual(['af-02']);
    const { f } = run(['bs-02']);
    expect(f.retainsUpstreamPath.get('af-02')).toBe(true);
    expect(candidates('bs-02', 'af-02')).toEqual([]);
  });

  it('bs-01 and bs-02 are substitute candidates for each other at af-01', () => {
    expect(candidates('bs-01', 'af-01')).toEqual(['bs-02']);
    expect(candidates('bs-02', 'af-01')).toEqual(['bs-01']);
    expect(candidates('bs-02', 'af-02')).toEqual([]);
  });

  it('camera suppliers: cs-01 is the single source of af-01 and af-02, af-03 has two', () => {
    expect(candidates('cs-01', 'af-01')).toEqual([]);
    expect(candidates('cs-01', 'af-02')).toEqual([]);
    expect(candidates('cs-02', 'af-03')).toEqual(['cs-03']);
    expect(candidates('cs-03', 'af-03')).toEqual(['cs-02']);
  });

  it('ps-03 is the only processor supplier of af-02', () => {
    expect(candidates('ps-03', 'af-02')).toEqual([]);
  });
});

describe('compare on the sample dataset', () => {
  it('disabling rm-06 matches the hand-computed diff', () => {
    const d = compareScenario(index, run(['rm-06']).p);
    // Hand-verified: rm-06 offline plus 25 affected (cm-06, cs-01..03, af-01..03, pr-01..03,
    // wh-01..03, dc-01..04, rd-01..08).
    expect(d.entitiesChangedState).toHaveLength(26);
    expect(d.entitiesChangedState.filter((c) => c.to === 'offline').map((c) => c.key)).toEqual([
      'rm-06',
    ]);
    // Outgoing relationships of those 26 entities: rm-06 4, cm-06 2, cs 4, af 9, wh 9, dc 8.
    expect(d.affectedRelationshipCount).toBe(36);
    // 45 entities all reachable from the six raw material suppliers. After: minus rm-06 and the
    // four entities fed only through it (cm-06, cs-01..03) = 40.
    expect(d.sourceReachable).toEqual({ before: 45, after: 40 });
    // The graph is one weak component and stays one without rm-06.
    expect(d.weakComponents).toEqual({ before: 1, after: 1 });
  });
});
