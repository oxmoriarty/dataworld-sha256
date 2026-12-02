import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph';
import { createAttributes, type Entity, type Relationship, type World } from '../model';
import { computeScenarioResult, findForbiddenTerms } from '../simulation';
import { buildReport, type ImpactReport } from './buildReport';
import { escapeMarkdown, reportFilename, reportToJson, reportToMarkdown } from './exportReport';

const GENERATED_AT = Date.UTC(2026, 0, 2, 3, 4, 5, 678);

const ent = (key: string, type: string, name = `Name ${key}`): Entity => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  name,
  attributes: createAttributes({}),
});
const rel = (key: string, type: string, source: string, destination: string): Relationship => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  source,
  destination,
  attributes: createAttributes({}),
});
const mkWorld = (
  entities: Entity[],
  relationships: Relationship[],
  flowTypes: string[],
  isSynthetic = false,
  name = 'Test world',
): World => ({
  id: 'w1',
  name,
  sourceLabel: 'Test',
  isSynthetic,
  schemaVersion: 1,
  flowTypes,
  entities,
  relationships,
  createdAt: 0,
  revision: 1,
});

function report(
  world: World,
  disrupted: string[],
  scenarioId: string | null = null,
  generatedAt: number | null = GENERATED_AT,
): ImpactReport {
  const built = buildGraph(world);
  if (!built.ok) throw new Error('bad graph');
  const result = computeScenarioResult(built.value.index, disrupted, world.flowTypes);
  return buildReport(world, { scenarioId, generatedAt }, result);
}

const readCsv = (file: string): Record<string, string>[] => {
  const text = readFileSync(new URL(`../../data/sample/${file}`, import.meta.url), 'utf8');
  const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
  const cols = (header ?? '').split(',');
  return rows.map((row) => {
    const cells = row.split(',');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
};
const slug = (s: string): string => s.toLowerCase().replace(/\s+/g, '_');
const col = (row: Record<string, string>, name: string): string => row[name] ?? '';

function sampleWorld(): World {
  const entities = readCsv('entities.csv').map((row) => ({
    ...ent(col(row, 'id'), slug(col(row, 'type'))),
    typeLabel: col(row, 'type'),
    name: col(row, 'name'),
  }));
  const relationships = readCsv('relationships.csv').map((row) => ({
    ...rel(
      col(row, 'relationship id'),
      slug(col(row, 'relationship type')),
      col(row, 'source id'),
      col(row, 'destination id'),
    ),
    typeLabel: col(row, 'relationship type'),
  }));
  const flow = [...new Set(relationships.map((r) => r.type))].sort();
  return mkWorld(entities, relationships, flow, true, 'Sample');
}

const sample = sampleWorld();
const bs02 = () => report(sample, ['bs-02'], 'scn-1');

describe('sample dataset, disruption of bs-02', () => {
  it('has the expected report shape', () => {
    const r = bs02();
    expect(r.disrupted).toHaveLength(1);
    expect(r.summary.counts.affectedEntities).toBe(15);
    expect(r.affectedRelationships).toHaveLength(22);
    expect(r.flowTypes).toHaveLength(6);
    expect(r.limitations).toContain('This dataset is synthetic.');
  });

  it('matches the committed JSON snapshot', async () => {
    await expect(reportToJson(bs02())).toMatchFileSnapshot('./__snapshots__/bs-02.report.json');
  });

  it('matches the committed Markdown snapshot', async () => {
    await expect(reportToMarkdown(bs02())).toMatchFileSnapshot('./__snapshots__/bs-02.report.md');
  });

  it('exports byte-identical text for repeat exports and separately built reports', () => {
    const a = bs02();
    expect(reportToJson(a)).toBe(reportToJson(a));
    expect(reportToMarkdown(a)).toBe(reportToMarkdown(a));
    const b = bs02();
    expect(reportToJson(b)).toBe(reportToJson(a));
    expect(reportToMarkdown(b)).toBe(reportToMarkdown(a));
  });

  it('is unchanged when the world lists are in another order', () => {
    const shuffled: World = {
      ...sample,
      entities: [...sample.entities].reverse(),
      relationships: [...sample.relationships].reverse(),
      flowTypes: [...sample.flowTypes].reverse(),
    };
    const other = report(shuffled, ['bs-02'], 'scn-1');
    expect(reportToJson(other)).toBe(reportToJson(bs02()));
    expect(reportToMarkdown(other)).toBe(reportToMarkdown(bs02()));
  });

  it('differs only in the generatedAt field and the Generated line when the time differs', () => {
    const later = report(sample, ['bs-02'], 'scn-1', GENERATED_AT + 1000);
    const strip = (t: string) =>
      t.replace(/^ *"generatedAt": .*\n/mu, '').replace(/^- Generated: .*\n/mu, '');
    expect(reportToJson(later)).not.toBe(reportToJson(bs02()));
    expect(strip(reportToJson(later))).toBe(strip(reportToJson(bs02())));
    expect(strip(reportToMarkdown(later))).toBe(strip(reportToMarkdown(bs02())));
  });

  it('JSON parses back with counts equal to list lengths and sorted keys', () => {
    const text = reportToJson(bs02());
    expect(text.endsWith('}\n')).toBe(true);
    const parsed = JSON.parse(text) as ImpactReport & { format: string; formatVersion: number };
    expect(parsed.format).toBe('dataworld.impact-report');
    expect(parsed.formatVersion).toBe(1);
    expect(parsed.generatedAt).toBe(GENERATED_AT);
    const c = parsed.summary.counts;
    expect(c.disrupted).toBe(parsed.disrupted.length);
    expect(c.affectedEntities).toBe(
      parsed.affectedByType.reduce((n, g) => n + g.entities.length, 0),
    );
    expect(c.affectedEntities).toBe(15);
    expect(c.affectedRelationships).toBe(parsed.affectedRelationships.length);
    expect(c.dependencyPaths).toBe(parsed.dependencyPaths.length);
    const keys = Object.keys(parsed);
    expect(keys).toEqual([...keys].sort());
  });

  it('Markdown has the limitations block, the structural statement and complete lists', () => {
    const r = bs02();
    const text = reportToMarkdown(r);
    expect(text).toContain('\n## Limitations\n');
    for (const l of r.limitations) expect(text).toContain(escapeMarkdown(l));
    expect(text).toContain(escapeMarkdown(r.alternatives.statement));
    expect(text).toContain('This dataset is synthetic.');
    expect(text).not.toContain('\r');
    expect(text.endsWith('\n')).toBe(true);
    const affected = text.split('## Affected relationships')[0]?.split('## Affected entities')[1];
    expect((affected?.match(/: \d+ hops?$/gmu) ?? []).length).toBe(15);
    expect(
      text.split('## Dependency paths')[1]?.split('## Alternatives')[0]?.match(/^- /gmu),
    ).toHaveLength(15);
  });

  it('passes the forbidden-term scan', () => {
    const r = bs02();
    expect(findForbiddenTerms(reportToJson(r))).toEqual([]);
    expect(findForbiddenTerms(reportToMarkdown(r))).toEqual([]);
  });
});

describe('exports of other reports', () => {
  it('exports a zero-affected report validly', () => {
    const w = mkWorld(
      [ent('a', 'site'), ent('b', 'site')],
      [rel('r1', 'supplies', 'b', 'a')],
      ['supplies'],
    );
    const r = report(w, ['a'], null, null);
    const json = JSON.parse(reportToJson(r)) as ImpactReport;
    expect(json.affectedByType).toEqual([]);
    expect(json.generatedAt).toBeNull();
    expect(json.summary.counts.affectedEntities).toBe(0);
    const text = reportToMarkdown(r);
    expect(text).toContain('No downstream entities are affected');
    expect(text).toContain('Generated: not available');
    expect(text).toContain('## Limitations');
    expect(findForbiddenTerms(text)).toEqual([]);
  });

  it('exports a report with no disrupted entity', () => {
    const w = mkWorld([ent('a', 'site')], [], ['supplies']);
    const r = report(w, ['nope']);
    expect(JSON.parse(reportToJson(r))).toMatchObject({ unknownDisrupted: ['nope'] });
    expect(reportToMarkdown(r)).toContain('Not in the dataset and not used: nope.');
  });

  it('escapes Markdown-significant characters in names and keys', () => {
    const hostile = [
      '# Heading',
      '[x](y)',
      '<script>alert(1)</script>',
      '`code`',
      'a|b',
      'line1\nline2\r\n# inject',
      '- item',
      '1. item',
      'http://evil.example',
      '![img](u)',
    ];
    const entities = [
      ent('src', 'site', 'Source'),
      ...hostile.map((n, i) => ent(`k${String(i)}`, 'part', n)),
    ];
    const rels = hostile.map((_, i) => rel(`r${String(i)}`, 'supplies', 'src', `k${String(i)}`));
    const w = mkWorld(entities, rels, ['supplies'], false, '# World [w](x)');
    const text = reportToMarkdown(report(w, ['src'], 'scn <b>'));
    expect(text).not.toMatch(/^# (?!Impact report$)/mu);
    expect(text).not.toContain('<script>');
    expect(text).not.toContain('<b>');
    expect(text).not.toMatch(/(?<!\\)\[x\]\(y\)/u);
    expect(text).not.toContain('`code`');
    expect(text).not.toMatch(/(?<!\\)\|/u);
    expect(text).not.toContain('http://');
    expect(text).not.toMatch(/^- (?:- item|1\. item)/mu);
    expect(text).toContain('\\# Heading');
    expect(text).toContain('\\[x\\]\\(y\\)');
    expect(text).toContain('line1 line2 \\# inject');
    // Only the generated headings start a line with #.
    for (const l of text.split('\n').filter((x) => x.startsWith('#'))) {
      expect(l).toMatch(/^#{1,3} (?:[A-Z]|\\?[#A-Za-z]+ ?\(\d+\))/u);
    }
    // JSON keeps the raw text.
    const json = JSON.parse(reportToJson(report(w, ['src']))) as ImpactReport;
    expect(json.affectedByType[0]?.entities.map((e) => e.name)).toContain(
      'line1\nline2\r\n# inject',
    );
  });
});

describe('reportFilename', () => {
  const r = (name: string, scenarioId: string | null) =>
    report(mkWorld([ent('a', 'site')], [], [], false, name), ['a'], scenarioId);
  it('is derived from the dataset name and scenario id only', () => {
    expect(reportFilename(r('Sample world', 'scn-1'), 'json')).toBe(
      'impact-report-Sample-world-scn-1.json',
    );
    expect(reportFilename(r('Sample world', null), 'md')).toBe(
      'impact-report-Sample-world-unsaved.md',
    );
  });
  it('sanitises path characters and falls back for empty names', () => {
    expect(reportFilename(r('../../etc/passwd', 'a/b'), 'json')).toBe(
      'impact-report-etc-passwd-a-b.json',
    );
    expect(reportFilename(r('日本', 'x'), 'json')).toBe('impact-report-world-x.json');
  });
});
