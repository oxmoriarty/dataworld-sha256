/**
 * Codec between the in-memory scenario result and impact report and the JSON stored in
 * `scenario_results.result` and `impact_reports.report` (design 16.7).
 *
 * - Every JSON object has a top-level `format: 1`. Decoding rejects any other value.
 * - `Map` and `Set` values are written as arrays (a map as `[key, value]` pairs), sorted by
 *   UTF-16 code units of the key. Paths keep their own order, which is meaningful.
 * - The JSON form is at most 1 MiB in the `jsonb::text` form PostgreSQL measures (see
 *   `jsonbTextBytes`). Encoding returns a validation error `too_large` beyond it.
 * - Decoding is strict: the exact field set, exact types, no unknown keys, no duplicate map keys,
 *   no NUL or lone surrogate in any string. It builds new objects and never copies an input
 *   object, so a hostile document cannot add or replace fields. Error issues carry a field path
 *   and a fixed issue code, never the offending value.
 *
 * Pure and deterministic. Round-trip: `decode(encode(x))` equals `x`.
 */
import type { GraphPath } from '../graph/traversal';
import { isJsonValue, jsonbTextBytes, RECORD_JSON_MAX_BYTES } from '../model/jsonSize';
import type { Hex, JsonObject, JsonValue } from '../model/types';
import type { ImpactReport } from '../report/buildReport';
import type { GlossaryEntry } from '../report/glossary';
import type { AlternativeFindings, SubstituteFinding } from '../simulation/alternatives';
import type { EntityStateChange, ScenarioDiff, ScenarioResult } from '../simulation/compare';
import type { PropagationResult } from '../simulation/propagate';
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError } from '../result/errors';

export const RECORD_FORMAT = 1;

class Bad extends Error {
  constructor(
    readonly field: string,
    readonly issue: string,
  ) {
    super(issue);
  }
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------------
// Encoding

/** A map as `[key, value]` pairs sorted by key code units. */
function mapPairs<V>(m: ReadonlyMap<string, V>, value: (v: V) => JsonValue): JsonValue[] {
  return [...m.keys()].sort(byCodeUnit).map((k): JsonValue => {
    const v = m.get(k) as V;
    return [k, value(v)];
  });
}

/** A set as an array sorted by code units. Kept for the format; no current type uses a Set. */
export function setToSortedArray(s: ReadonlySet<string>): string[] {
  return [...s].sort(byCodeUnit);
}

function checkSize(body: JsonObject, field: string): Result<JsonObject, ValidationError> {
  if (jsonbTextBytes(body) > RECORD_JSON_MAX_BYTES) {
    return err(validation([{ field, issue: 'too_large' }]));
  }
  return ok(body);
}

function pathJson(p: GraphPath): JsonValue {
  return { entities: [...p.entities], relationships: [...p.relationships] };
}

export function encodeScenarioResult(result: ScenarioResult): Result<JsonObject, ValidationError> {
  const { propagation: p, alternatives: a, diff: d } = result;
  const body: JsonObject = {
    format: RECORD_FORMAT,
    propagation: {
      disrupted: [...p.disrupted],
      unknownDisrupted: [...p.unknownDisrupted],
      affected: [...p.affected],
      noAffected: p.noAffected,
      hops: mapPairs(p.hops, (n) => n),
      paths: mapPairs(p.paths, pathJson),
      affectedRelationships: [...p.affectedRelationships],
      flowTypes: [...p.flowTypes],
    },
    alternatives: {
      retainsUpstreamPath: mapPairs(a.retainsUpstreamPath, (b) => b),
      substitutes: a.substitutes.map((s) => ({
        disrupted: s.disrupted,
        downstream: s.downstream,
        candidates: [...s.candidates],
      })),
      statement: a.statement,
    },
    diff: {
      entitiesChangedState: d.entitiesChangedState.map((c) => ({
        key: c.key,
        from: c.from,
        to: c.to,
      })),
      affectedRelationships: [...d.affectedRelationships],
      affectedRelationshipCount: d.affectedRelationshipCount,
      sourceReachable: { before: d.sourceReachable.before, after: d.sourceReachable.after },
      weakComponents: { before: d.weakComponents.before, after: d.weakComponents.after },
    },
  };
  const valid = checkJson(body, 'result');
  return valid.ok ? checkSize(body, 'result') : valid;
}

export function encodeReport(report: ImpactReport): Result<JsonObject, ValidationError> {
  const r = report;
  const ref = (e: { key: string; name: string; type: string; typeLabel: string }): JsonValue => ({
    key: e.key,
    name: e.name,
    type: e.type,
    typeLabel: e.typeLabel,
  });
  const body: JsonObject = {
    format: RECORD_FORMAT,
    scenarioId: r.scenarioId,
    generatedAt: r.generatedAt,
    dataset: {
      name: r.dataset.name,
      datasetHash: r.dataset.datasetHash,
      isSynthetic: r.dataset.isSynthetic,
    },
    summary: {
      counts: {
        disrupted: r.summary.counts.disrupted,
        unknownDisrupted: r.summary.counts.unknownDisrupted,
        affectedEntities: r.summary.counts.affectedEntities,
        affectedRelationships: r.summary.counts.affectedRelationships,
        dependencyPaths: r.summary.counts.dependencyPaths,
      },
      sentences: [...r.summary.sentences],
    },
    disruptionType: r.disruptionType,
    disrupted: r.disrupted.map(ref),
    unknownDisrupted: [...r.unknownDisrupted],
    assumptions: [...r.assumptions],
    flowTypes: [...r.flowTypes],
    affectedByType: r.affectedByType.map((g) => ({
      type: g.type,
      typeLabel: g.typeLabel,
      entities: g.entities.map((e) => ({ ...(ref(e) as JsonObject), hops: e.hops })),
    })),
    affectedRelationships: r.affectedRelationships.map((x) => ({
      key: x.key,
      type: x.type,
      typeLabel: x.typeLabel,
      source: x.source,
      destination: x.destination,
    })),
    dependencyPaths: r.dependencyPaths.map((x) => ({
      target: x.target,
      entities: [...x.entities],
      relationships: [...x.relationships],
    })),
    alternatives: {
      retainsUpstreamPath: r.alternatives.retainsUpstreamPath.map((x) => ({
        key: x.key,
        retains: x.retains,
      })),
      substitutes: r.alternatives.substitutes.map((s) => ({
        disrupted: s.disrupted,
        downstream: s.downstream,
        candidates: [...s.candidates],
      })),
      statement: r.alternatives.statement,
    },
    networkChanges: r.networkChanges.map((n) => ({
      label: n.label,
      explanation: n.explanation,
      before: n.before,
      after: n.after,
    })),
    limitations: [...r.limitations],
    glossary: r.glossary.map((g) => ({ term: g.term, explanation: g.explanation })),
  };
  const valid = checkJson(body, 'report');
  return valid.ok ? checkSize(body, 'report') : valid;
}

/** Strings must be storable in jsonb (no NUL, no lone surrogate) and numbers finite. */
function checkJson(body: JsonObject, field: string): Result<JsonObject, ValidationError> {
  try {
    walkStrings(body, 0);
  } catch (e) {
    if (e instanceof Bad) return err(validation([{ field, issue: e.issue }]));
    throw e;
  }
  return isJsonValue(body) ? ok(body) : err(validation([{ field, issue: 'not_json' }]));
}

function walkStrings(v: JsonValue, depth: number): void {
  if (typeof v === 'string') {
    if (!storable(v)) throw new Bad('', 'invalid_string');
    return;
  }
  if (typeof v !== 'object' || v === null) return;
  if (depth > 64) throw new Bad('', 'not_json');
  if (Array.isArray(v)) {
    for (const x of v as readonly JsonValue[]) walkStrings(x, depth + 1);
    return;
  }
  for (const k of Object.keys(v)) {
    if (!storable(k)) throw new Bad('', 'invalid_string');
    walkStrings((v as Readonly<Record<string, JsonValue>>)[k] as JsonValue, depth + 1);
  }
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** No NUL and no lone surrogate: what a `jsonb` column can hold. */
function storable(s: string): boolean {
  return !s.includes('\u0000') && !LONE_SURROGATE.test(s);
}

// ---------------------------------------------------------------------------------------------
// Decoding

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

const at = (path: string, key: string): string => (path === '' ? key : `${path}.${key}`);
const idx = (path: string, i: number): string => `${path}[${String(i)}]`;

/** Reads exactly the named fields of an object. Unknown fields are rejected. */
function fields(v: unknown, path: string, names: readonly string[]): Obj {
  if (!isObj(v)) throw new Bad(path, 'must_be_object');
  for (const k of Object.keys(v)) {
    if (!names.includes(k)) throw new Bad(at(path, k), 'unknown_field');
  }
  for (const k of names) {
    if (!Object.hasOwn(v, k)) throw new Bad(at(path, k), 'required');
  }
  return v;
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string') throw new Bad(path, 'must_be_string');
  if (!storable(v)) throw new Bad(path, 'invalid_string');
  return v;
}

function count(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
    throw new Bad(path, 'invalid_number');
  }
  return v;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') throw new Bad(path, 'must_be_boolean');
  return v;
}

function list<T>(v: unknown, path: string, item: (x: unknown, p: string) => T): T[] {
  if (!Array.isArray(v)) throw new Bad(path, 'must_be_list');
  return (v as unknown[]).map((x, i) => item(x, idx(path, i)));
}

const strings = (v: unknown, path: string): string[] => list(v, path, str);

/** `[key, value]` pairs into a Map. Duplicate keys are rejected. */
function pairMap<V>(v: unknown, path: string, value: (x: unknown, p: string) => V): Map<string, V> {
  const out = new Map<string, V>();
  list(v, path, (pair, p) => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Bad(p, 'must_be_pair');
    const k = str(pair[0], `${p}[0]`);
    if (out.has(k)) throw new Bad(`${p}[0]`, 'duplicate');
    out.set(k, value(pair[1], `${p}[1]`));
    return null;
  });
  return out;
}

function decodePath(v: unknown, path: string): GraphPath {
  const o = fields(v, path, ['entities', 'relationships']);
  return {
    entities: strings(o.entities, at(path, 'entities')),
    relationships: strings(o.relationships, at(path, 'relationships')),
  };
}

function beforeAfter(v: unknown, path: string): { before: number; after: number } {
  const o = fields(v, path, ['before', 'after']);
  return { before: count(o.before, at(path, 'before')), after: count(o.after, at(path, 'after')) };
}

function header(v: unknown, field: string): Obj {
  if (!isObj(v)) throw new Bad(field, 'must_be_object');
  if (v.format !== RECORD_FORMAT) throw new Bad(`${field}.format`, 'unsupported');
  if (!isJsonValue(v)) throw new Bad(field, 'not_json');
  if (jsonbTextBytes(v) > RECORD_JSON_MAX_BYTES) throw new Bad(field, 'too_large');
  return v;
}

function guard<T>(run: () => T): Result<T, ValidationError> {
  try {
    return ok(run());
  } catch (e) {
    if (e instanceof Bad) return err(validation([{ field: e.field, issue: e.issue }]));
    throw e;
  }
}

export function decodeScenarioResult(json: unknown): Result<ScenarioResult, ValidationError> {
  return guard(() => {
    const top = header(json, 'result');
    const o = fields(top, 'result', ['format', 'propagation', 'alternatives', 'diff']);
    const pp = 'result.propagation';
    const p = fields(o.propagation, pp, [
      'disrupted',
      'unknownDisrupted',
      'affected',
      'noAffected',
      'hops',
      'paths',
      'affectedRelationships',
      'flowTypes',
    ]);
    const propagation: PropagationResult = {
      disrupted: strings(p.disrupted, at(pp, 'disrupted')),
      unknownDisrupted: strings(p.unknownDisrupted, at(pp, 'unknownDisrupted')),
      affected: strings(p.affected, at(pp, 'affected')),
      noAffected: bool(p.noAffected, at(pp, 'noAffected')),
      hops: pairMap(p.hops, at(pp, 'hops'), count),
      paths: pairMap(p.paths, at(pp, 'paths'), decodePath),
      affectedRelationships: strings(p.affectedRelationships, at(pp, 'affectedRelationships')),
      flowTypes: strings(p.flowTypes, at(pp, 'flowTypes')),
    };

    const ap = 'result.alternatives';
    const a = fields(o.alternatives, ap, ['retainsUpstreamPath', 'substitutes', 'statement']);
    const alternatives: AlternativeFindings = {
      retainsUpstreamPath: pairMap(a.retainsUpstreamPath, at(ap, 'retainsUpstreamPath'), bool),
      substitutes: list(a.substitutes, at(ap, 'substitutes'), (x, sp): SubstituteFinding => {
        const s = fields(x, sp, ['disrupted', 'downstream', 'candidates']);
        return {
          disrupted: str(s.disrupted, at(sp, 'disrupted')),
          downstream: str(s.downstream, at(sp, 'downstream')),
          candidates: strings(s.candidates, at(sp, 'candidates')),
        };
      }),
      statement: str(a.statement, at(ap, 'statement')),
    };

    const dp = 'result.diff';
    const d = fields(o.diff, dp, [
      'entitiesChangedState',
      'affectedRelationships',
      'affectedRelationshipCount',
      'sourceReachable',
      'weakComponents',
    ]);
    const diff: ScenarioDiff = {
      entitiesChangedState: list(
        d.entitiesChangedState,
        at(dp, 'entitiesChangedState'),
        (x, cp): EntityStateChange => {
          const c = fields(x, cp, ['key', 'from', 'to']);
          if (c.from !== 'operational') throw new Bad(at(cp, 'from'), 'invalid_value');
          if (c.to !== 'offline' && c.to !== 'affected')
            throw new Bad(at(cp, 'to'), 'invalid_value');
          return { key: str(c.key, at(cp, 'key')), from: 'operational', to: c.to };
        },
      ),
      affectedRelationships: strings(d.affectedRelationships, at(dp, 'affectedRelationships')),
      affectedRelationshipCount: count(
        d.affectedRelationshipCount,
        at(dp, 'affectedRelationshipCount'),
      ),
      sourceReachable: beforeAfter(d.sourceReachable, at(dp, 'sourceReachable')),
      weakComponents: beforeAfter(d.weakComponents, at(dp, 'weakComponents')),
    };
    return { propagation, alternatives, diff };
  });
}

const REF = ['key', 'name', 'type', 'typeLabel'] as const;

function decodeRef(v: unknown, path: string, extra: readonly string[] = []) {
  const o = fields(v, path, [...REF, ...extra]);
  return {
    o,
    ref: {
      key: str(o.key, at(path, 'key')),
      name: str(o.name, at(path, 'name')),
      type: str(o.type, at(path, 'type')),
      typeLabel: str(o.typeLabel, at(path, 'typeLabel')),
    },
  };
}

export function decodeReport(json: unknown): Result<ImpactReport, ValidationError> {
  return guard(() => {
    const top = header(json, 'report');
    const o = fields(top, 'report', [
      'format',
      'scenarioId',
      'generatedAt',
      'dataset',
      'summary',
      'disruptionType',
      'disrupted',
      'unknownDisrupted',
      'assumptions',
      'flowTypes',
      'affectedByType',
      'affectedRelationships',
      'dependencyPaths',
      'alternatives',
      'networkChanges',
      'limitations',
      'glossary',
    ]);
    const scenarioId = o.scenarioId === null ? null : str(o.scenarioId, 'report.scenarioId');
    const generatedAt = o.generatedAt === null ? null : count(o.generatedAt, 'report.generatedAt');

    const ds = fields(o.dataset, 'report.dataset', ['name', 'datasetHash', 'isSynthetic']);
    const hash = ds.datasetHash;
    if (hash !== null && (typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/.test(hash))) {
      throw new Bad('report.dataset.datasetHash', 'invalid_hash');
    }

    const sm = fields(o.summary, 'report.summary', ['counts', 'sentences']);
    const cn = fields(sm.counts, 'report.summary.counts', [
      'disrupted',
      'unknownDisrupted',
      'affectedEntities',
      'affectedRelationships',
      'dependencyPaths',
    ]);
    const cp = 'report.summary.counts';

    if (o.disruptionType !== 'set_state offline') {
      throw new Bad('report.disruptionType', 'invalid_value');
    }

    const al = fields(o.alternatives, 'report.alternatives', [
      'retainsUpstreamPath',
      'substitutes',
      'statement',
    ]);
    const alp = 'report.alternatives';

    return {
      scenarioId,
      generatedAt,
      dataset: {
        name: str(ds.name, 'report.dataset.name'),
        datasetHash: hash as Hex | null,
        isSynthetic: bool(ds.isSynthetic, 'report.dataset.isSynthetic'),
      },
      summary: {
        counts: {
          disrupted: count(cn.disrupted, at(cp, 'disrupted')),
          unknownDisrupted: count(cn.unknownDisrupted, at(cp, 'unknownDisrupted')),
          affectedEntities: count(cn.affectedEntities, at(cp, 'affectedEntities')),
          affectedRelationships: count(cn.affectedRelationships, at(cp, 'affectedRelationships')),
          dependencyPaths: count(cn.dependencyPaths, at(cp, 'dependencyPaths')),
        },
        sentences: strings(sm.sentences, 'report.summary.sentences'),
      },
      disruptionType: 'set_state offline',
      disrupted: list(o.disrupted, 'report.disrupted', (x, p) => decodeRef(x, p).ref),
      unknownDisrupted: strings(o.unknownDisrupted, 'report.unknownDisrupted'),
      assumptions: strings(o.assumptions, 'report.assumptions'),
      flowTypes: strings(o.flowTypes, 'report.flowTypes'),
      affectedByType: list(o.affectedByType, 'report.affectedByType', (x, p) => {
        const g = fields(x, p, ['type', 'typeLabel', 'entities']);
        return {
          type: str(g.type, at(p, 'type')),
          typeLabel: str(g.typeLabel, at(p, 'typeLabel')),
          entities: list(g.entities, at(p, 'entities'), (e, ep) => {
            const { o: eo, ref } = decodeRef(e, ep, ['hops']);
            return { ...ref, hops: count(eo.hops, at(ep, 'hops')) };
          }),
        };
      }),
      affectedRelationships: list(
        o.affectedRelationships,
        'report.affectedRelationships',
        (x, p) => {
          const r = fields(x, p, ['key', 'type', 'typeLabel', 'source', 'destination']);
          return {
            key: str(r.key, at(p, 'key')),
            type: str(r.type, at(p, 'type')),
            typeLabel: str(r.typeLabel, at(p, 'typeLabel')),
            source: str(r.source, at(p, 'source')),
            destination: str(r.destination, at(p, 'destination')),
          };
        },
      ),
      dependencyPaths: list(o.dependencyPaths, 'report.dependencyPaths', (x, p) => {
        const r = fields(x, p, ['target', 'entities', 'relationships']);
        return {
          target: str(r.target, at(p, 'target')),
          entities: strings(r.entities, at(p, 'entities')),
          relationships: strings(r.relationships, at(p, 'relationships')),
        };
      }),
      alternatives: {
        retainsUpstreamPath: list(
          al.retainsUpstreamPath,
          at(alp, 'retainsUpstreamPath'),
          (x, p) => {
            const r = fields(x, p, ['key', 'retains']);
            return { key: str(r.key, at(p, 'key')), retains: bool(r.retains, at(p, 'retains')) };
          },
        ),
        substitutes: list(al.substitutes, at(alp, 'substitutes'), (x, p) => {
          const s = fields(x, p, ['disrupted', 'downstream', 'candidates']);
          return {
            disrupted: str(s.disrupted, at(p, 'disrupted')),
            downstream: str(s.downstream, at(p, 'downstream')),
            candidates: strings(s.candidates, at(p, 'candidates')),
          };
        }),
        statement: str(al.statement, at(alp, 'statement')),
      },
      networkChanges: list(o.networkChanges, 'report.networkChanges', (x, p) => {
        const n = fields(x, p, ['label', 'explanation', 'before', 'after']);
        return {
          label: str(n.label, at(p, 'label')),
          explanation: str(n.explanation, at(p, 'explanation')),
          before: count(n.before, at(p, 'before')),
          after: count(n.after, at(p, 'after')),
        };
      }),
      limitations: strings(o.limitations, 'report.limitations'),
      glossary: list(o.glossary, 'report.glossary', (x, p): GlossaryEntry => {
        const g = fields(x, p, ['term', 'explanation']);
        return {
          term: str(g.term, at(p, 'term')),
          explanation: str(g.explanation, at(p, 'explanation')),
        };
      }),
    };
  });
}
