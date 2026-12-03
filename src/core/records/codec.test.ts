import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph';
import {
  createAttributes,
  type Entity,
  type JsonObject,
  type Relationship,
  type World,
} from '../model';
import { RECORD_JSON_MAX_BYTES, jsonbTextBytes } from '../model/jsonSize';
import { validateStoredReport, validateStoredScenarioResult } from '../model/validate';
import { buildReport, type ImpactReport } from '../report';
import { computeScenarioResult, type ScenarioResult } from '../simulation';
import {
  decodeReport,
  decodeScenarioResult,
  encodeReport,
  encodeScenarioResult,
  setToSortedArray,
} from './codec';

const ent = (key: string, type = 't'): Entity => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  name: `Name ${key}`,
  attributes: createAttributes({}),
});
const rel = (i: number, source: string, destination: string, type = 'flow'): Relationship => ({
  key: `r${String(i).padStart(4, '0')}`,
  type,
  typeLabel: type,
  source,
  destination,
  attributes: createAttributes({}),
});
const world = (entities: Entity[], relationships: Relationship[]): World => ({
  id: 'w',
  name: 'W',
  sourceLabel: 'T',
  isSynthetic: false,
  schemaVersion: 1,
  flowTypes: ['flow'],
  entities,
  relationships,
  createdAt: 0,
  revision: 1,
});

function run(w: World, disrupted: string[]): { result: ScenarioResult; report: ImpactReport } {
  const built = buildGraph(w);
  if (!built.ok) throw new Error('bad graph');
  const result = computeScenarioResult(built.value.index, disrupted, w.flowTypes);
  return { result, report: buildReport(w, { scenarioId: 's1', generatedAt: 1000 }, result) };
}

const chain = (): World =>
  world(
    ['a', 'b', 'c', 'd', 'e'].map((k) => ent(k, k < 'c' ? 'x' : 'y')),
    [rel(0, 'a', 'b'), rel(1, 'b', 'c'), rel(2, 'c', 'd'), rel(3, 'a', 'e'), rel(4, 'e', 'c')],
  );

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};

describe('result codec', () => {
  it('writes format 1 and maps as sorted pair arrays', () => {
    const { result } = run(chain(), ['b']);
    const json = unwrap(encodeScenarioResult(result));
    expect(json.format).toBe(1);
    const hops = (json.propagation as { hops: [string, number][] }).hops;
    expect(hops.map((p) => p[0])).toEqual(['c', 'd']);
    expect(Object.keys(json)).toEqual(['format', 'propagation', 'alternatives', 'diff']);
  });

  it('round-trips a result (Maps restored)', () => {
    const { result } = run(chain(), ['b']);
    const back = unwrap(decodeScenarioResult(unwrap(encodeScenarioResult(result))));
    expect(back).toEqual(result);
    expect(back.propagation.hops).toBeInstanceOf(Map);
    expect(back.propagation.paths).toBeInstanceOf(Map);
    expect(back.alternatives.retainsUpstreamPath).toBeInstanceOf(Map);
  });

  it('survives a JSON text round trip byte for byte', () => {
    const { result } = run(chain(), ['b', 'zz']);
    const json = unwrap(encodeScenarioResult(result));
    const text = JSON.stringify(json);
    const again = unwrap(encodeScenarioResult(unwrap(decodeScenarioResult(JSON.parse(text)))));
    expect(JSON.stringify(again)).toBe(text);
  });

  it('sorts keys by UTF-16 code units, not locale or code point', () => {
    // U+FF5E (BMP) sorts after U+1F600 (surrogate pair D83D...) in code points but before in units.
    const keys = ['\uff5e', '\u{1f600}', 'B', 'a', 'Z'];
    const w = world(
      keys.map((k) => ent(k)),
      [],
    );
    const { result } = run(w, []);
    const m = new Map<string, number>(keys.map((k, i) => [k, i]));
    const json = unwrap(
      encodeScenarioResult({
        ...result,
        propagation: { ...result.propagation, hops: m, affected: keys },
      }),
    );
    const order = (json.propagation as { hops: [string, number][] }).hops.map((p) => p[0]);
    expect(order).toEqual([...keys].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    expect(order.indexOf('\u{1f600}')).toBeLessThan(order.indexOf('\uff5e'));
  });

  it('round-trips arbitrary graphs and disruptions (property)', () => {
    const arb = fc
      .record({
        n: fc.integer({ min: 1, max: 12 }),
        edges: fc.array(fc.tuple(fc.nat(11), fc.nat(11)), { maxLength: 30 }),
        pick: fc.array(fc.nat(13), { maxLength: 5 }),
      })
      .map(({ n, edges, pick }) => {
        const keys = Array.from({ length: n }, (_, i) => `k${String(i)}`);
        const rels = edges
          .filter(([s, d]) => s < n && d < n)
          .map(([s, d], i) => rel(i, `k${String(s)}`, `k${String(d)}`));
        return {
          w: world(
            keys.map((k) => ent(k, Number(k.slice(1)) % 2 ? 'x' : 'y')),
            rels,
          ),
          pick,
        };
      });
    fc.assert(
      fc.property(arb, ({ w, pick }) => {
        const { result, report } = run(
          w,
          pick.map((p) => `k${String(p)}`),
        );
        expect(unwrap(decodeScenarioResult(unwrap(encodeScenarioResult(result))))).toEqual(result);
        expect(unwrap(decodeReport(unwrap(encodeReport(report))))).toEqual(report);
        const a = JSON.stringify(unwrap(encodeScenarioResult(result)));
        const b = JSON.stringify(
          unwrap(encodeScenarioResult(unwrap(decodeScenarioResult(JSON.parse(a) as unknown)))),
        );
        expect(b).toBe(a);
      }),
      { numRuns: 60 },
    );
  });

  it('rejects an unknown or missing format', () => {
    const json = unwrap(encodeScenarioResult(run(chain(), ['b']).result));
    for (const format of [2, 0, '1', null]) {
      const r = decodeScenarioResult({ ...json, format });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.issues).toEqual([{ field: 'result.format', issue: 'unsupported' }]);
      }
    }
    const rest: Record<string, unknown> = { ...json };
    delete rest.format;
    expect(decodeScenarioResult(rest).ok).toBe(false);
  });

  it('rejects wrong shapes, unknown keys and duplicate map keys without echoing values', () => {
    const json = unwrap(encodeScenarioResult(run(chain(), ['b']).result)) as {
      propagation: Record<string, unknown>;
    } & JsonObject;
    const bad = (mutate: (j: Record<string, unknown>) => void) => {
      const copy = structuredClone(json) as Record<string, unknown>;
      mutate(copy);
      return decodeScenarioResult(copy);
    };
    const prop = (j: Record<string, unknown>) => j.propagation as Record<string, unknown>;
    expect(bad((j) => (j.extra = 1)).ok).toBe(false);
    expect(
      bad(
        (j) =>
          (prop(j).hops = [
            ['c', 1],
            ['c', 2],
          ]),
      ).ok,
    ).toBe(false);
    expect(bad((j) => (prop(j).hops = [['c', 1.5]])).ok).toBe(false);
    expect(bad((j) => (prop(j).hops = [['c', -1]])).ok).toBe(false);
    expect(bad((j) => (prop(j).hops = 'x')).ok).toBe(false);
    expect(bad((j) => (prop(j).disrupted = ['a\u0000'])).ok).toBe(false);
    expect(bad((j) => (prop(j).disrupted = ['\ud800'])).ok).toBe(false);
    expect(bad((j) => (prop(j).noAffected = 'yes')).ok).toBe(false);
    const r = bad((j) => (prop(j).disrupted = ['SECRET\u0000']));
    expect(JSON.stringify(r)).not.toContain('SECRET');
    expect(decodeScenarioResult(null).ok).toBe(false);
    expect(decodeScenarioResult([]).ok).toBe(false);
  });

  it('keeps hostile keys as data and never touches prototypes', () => {
    const json = unwrap(encodeScenarioResult(run(chain(), ['b']).result));
    const hostile = JSON.parse(
      JSON.stringify(json).replace('"propagation"', '"__proto__"'),
    ) as unknown;
    expect(decodeScenarioResult(hostile).ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects an oversized result with too_large and stores nothing', () => {
    const { result } = run(chain(), ['b']);
    const big = 'x'.repeat(RECORD_JSON_MAX_BYTES);
    const r = encodeScenarioResult({
      ...result,
      alternatives: { ...result.alternatives, statement: big },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.issues).toEqual([{ field: 'result', issue: 'too_large' }]);
    }
  });

  it('measures the size in the jsonb text form', () => {
    expect(jsonbTextBytes({})).toBe(2);
    expect(jsonbTextBytes({ a: 1, b: [1, 2] })).toBe('{"a": 1, "b": [1, 2]}'.length);
    expect(jsonbTextBytes('é€\u{1f600}')).toBe(2 + 2 + 3 + 4);
    // A value exactly at the limit passes; one byte over fails.
    const pad = (n: number) => ({ format: 1, s: 'x'.repeat(n) });
    const overhead = jsonbTextBytes(pad(0));
    const atLimit = pad(RECORD_JSON_MAX_BYTES - overhead);
    expect(jsonbTextBytes(atLimit)).toBe(RECORD_JSON_MAX_BYTES);
    const ok = validateStoredScenarioResult({
      id: 'i',
      worldId: 'w',
      scenarioId: 's',
      datasetHash: `0x${'0'.repeat(64)}`,
      computedAt: 1,
      result: atLimit,
    });
    expect(ok.ok).toBe(true);
    const over = validateStoredScenarioResult({
      id: 'i',
      worldId: 'w',
      scenarioId: 's',
      datasetHash: `0x${'0'.repeat(64)}`,
      computedAt: 1,
      result: pad(RECORD_JSON_MAX_BYTES - overhead + 1),
    });
    expect(over.ok).toBe(false);
  });

  it('writes a Set as a sorted array', () => {
    expect(setToSortedArray(new Set(['b', '\u{1f600}', 'a', '\uff5e']))).toEqual([
      'a',
      'b',
      '\u{1f600}',
      '\uff5e',
    ]);
  });
});

describe('report codec', () => {
  it('writes format 1 and round-trips', () => {
    const { report } = run(chain(), ['b']);
    const json = unwrap(encodeReport(report));
    expect(json.format).toBe(1);
    expect(unwrap(decodeReport(json))).toEqual(report);
  });

  it('round-trips an unsaved report (null scenario id and time) and a null hash', () => {
    const w = chain();
    const built = buildGraph(w);
    if (!built.ok) throw new Error('x');
    const report = buildReport(
      w,
      { scenarioId: null, generatedAt: null },
      computeScenarioResult(built.value.index, [], w.flowTypes),
    );
    expect(unwrap(decodeReport(unwrap(encodeReport(report))))).toEqual(report);
  });

  it('rejects unknown format, bad hash, unknown keys and wrong types', () => {
    const json = unwrap(encodeReport(run(chain(), ['b']).report)) as Record<string, unknown>;
    expect(decodeReport({ ...json, format: 2 }).ok).toBe(false);
    expect(decodeReport({ ...json, extra: true }).ok).toBe(false);
    expect(decodeReport({ ...json, generatedAt: -1 }).ok).toBe(false);
    expect(
      decodeReport({ ...json, dataset: { name: 'x', datasetHash: '0xZZ', isSynthetic: false } }).ok,
    ).toBe(false);
    expect(decodeReport({ ...json, glossary: [{ term: 1, explanation: 'x' }] }).ok).toBe(false);
    expect(decodeReport({ ...json, disruptionType: 'other' }).ok).toBe(false);
  });

  it('rejects an oversized report', () => {
    const { report } = run(chain(), ['b']);
    const r = encodeReport({ ...report, limitations: ['x'.repeat(RECORD_JSON_MAX_BYTES)] });
    expect(r.ok).toBe(false);
  });
});

describe('stored record validators', () => {
  const base = {
    id: 'i',
    worldId: 'w',
    scenarioId: 's',
    datasetHash: `0x${'a'.repeat(64)}`,
    computedAt: 5,
    result: { format: 1 },
  };
  it('accepts a well-formed result record and rejects bad fields', () => {
    expect(validateStoredScenarioResult(base).ok).toBe(true);
    expect(validateStoredScenarioResult({ ...base, result: { format: 2 } }).ok).toBe(false);
    expect(validateStoredScenarioResult({ ...base, result: [] }).ok).toBe(false);
    expect(validateStoredScenarioResult({ ...base, datasetHash: '0xAB' }).ok).toBe(false);
    expect(validateStoredScenarioResult({ ...base, computedAt: 1.5 }).ok).toBe(false);
    expect(validateStoredScenarioResult({ ...base, result: { format: 1, n: NaN } }).ok).toBe(false);
  });
  it('accepts a well-formed report record', () => {
    const rec = {
      id: 'i',
      worldId: 'w',
      scenarioResultId: 'r',
      createdAt: 5,
      report: { format: 1 },
    };
    expect(validateStoredReport(rec).ok).toBe(true);
    expect(validateStoredReport({ ...rec, report: { format: 3 } }).ok).toBe(false);
    expect(validateStoredReport({ ...rec, scenarioResultId: '' }).ok).toBe(false);
  });
});
