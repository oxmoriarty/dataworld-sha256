/**
 * Impact report model (R-7.1, design 9). `buildReport` is pure and deterministic: the scenario id
 * and the generation time come from the caller, nothing reads the clock. Rendering (view,
 * Markdown, JSON) belongs to later tasks.
 */
import type { Entity, Hex, Relationship, World } from '../model/types';
import { compareKeys } from '../graph/graphIndex';
import { buildLimitations, type ScenarioResult } from '../simulation';
import { excludedTypeLabels } from './excludedTypes';
import {
  CONNECTED_GROUPS_EXPLANATION,
  CONNECTED_GROUPS_LABEL,
  GLOSSARY,
  REACHABLE_FROM_SOURCE_EXPLANATION,
  REACHABLE_FROM_SOURCE_LABEL,
  type GlossaryEntry,
} from './glossary';
import { summarySentences, type ReportCounts } from './summary';

export interface ReportInput {
  /** Null for an unsaved session scenario. */
  readonly scenarioId: string | null;
  /** Epoch milliseconds supplied by the caller. Null when not generated yet. */
  readonly generatedAt: number | null;
}

export interface ReportEntityRef {
  readonly key: string;
  readonly name: string;
  readonly type: string;
  readonly typeLabel: string;
}

export interface ReportAffectedEntity extends ReportEntityRef {
  readonly hops: number;
}

export interface ReportAffectedGroup {
  readonly type: string;
  readonly typeLabel: string;
  readonly entities: readonly ReportAffectedEntity[];
}

export interface ReportRelationship {
  readonly key: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly source: string;
  readonly destination: string;
}

export interface ReportPath {
  /** The affected entity key at the end of the path. */
  readonly target: string;
  readonly entities: readonly string[];
  readonly relationships: readonly string[];
}

export interface ReportSubstitute {
  readonly disrupted: string;
  readonly downstream: string;
  readonly candidates: readonly string[];
}

export interface ReportNetworkChange {
  readonly label: string;
  readonly explanation: string;
  readonly before: number;
  readonly after: number;
}

export interface ImpactReport {
  readonly scenarioId: string | null;
  readonly generatedAt: number | null;
  readonly dataset: {
    readonly name: string;
    readonly datasetHash: Hex | null;
    readonly isSynthetic: boolean;
  };
  readonly summary: {
    readonly counts: ReportCounts;
    readonly sentences: readonly string[];
  };
  readonly disruptionType: 'set_state offline';
  readonly disrupted: readonly ReportEntityRef[];
  /** Requested keys that are not entities in the dataset. */
  readonly unknownDisrupted: readonly string[];
  readonly assumptions: readonly string[];
  readonly flowTypes: readonly string[];
  readonly affectedByType: readonly ReportAffectedGroup[];
  readonly affectedRelationships: readonly ReportRelationship[];
  readonly dependencyPaths: readonly ReportPath[];
  readonly alternatives: {
    readonly retainsUpstreamPath: readonly { readonly key: string; readonly retains: boolean }[];
    readonly substitutes: readonly ReportSubstitute[];
    readonly statement: string;
  };
  readonly networkChanges: readonly ReportNetworkChange[];
  readonly limitations: readonly string[];
  readonly glossary: readonly GlossaryEntry[];
}

/** R-7.1 assumptions block. Fixed wording, connectivity facts only. */
export const REPORT_ASSUMPTIONS: readonly string[] = [
  'Each disrupted entity is set to offline. No other change is made.',
  'Propagation follows only relationships whose type is a selected flow type, from source to destination.',
  'Each affected entity is shown with its shortest path from the nearest disrupted entity.',
];

const ref = (e: Entity | undefined, key: string): ReportEntityRef => {
  if (!e) throw new Error(`Entity ${key} is not in the world the report was built from.`);
  return { key, name: e.name, type: e.type, typeLabel: e.typeLabel };
};

export function buildReport(
  world: World,
  input: ReportInput,
  result: ScenarioResult,
): ImpactReport {
  const { propagation, alternatives, diff } = result;
  const entities = new Map<string, Entity>(world.entities.map((e) => [e.key, e]));
  const relationships = new Map<string, Relationship>(world.relationships.map((r) => [r.key, r]));

  const disrupted = propagation.disrupted.map((k) => ref(entities.get(k), k));

  const affected: ReportAffectedEntity[] = propagation.affected.map((k) => ({
    ...ref(entities.get(k), k),
    hops: propagation.hops.get(k) ?? 0,
  }));
  affected.sort(
    (a, b) => compareKeys(a.type, b.type) || a.hops - b.hops || compareKeys(a.key, b.key),
  );
  const groups: { type: string; typeLabel: string; entities: ReportAffectedEntity[] }[] = [];
  for (const e of affected) {
    const last = groups[groups.length - 1];
    if (last?.type === e.type) last.entities.push(e);
    else groups.push({ type: e.type, typeLabel: e.typeLabel, entities: [e] });
  }

  const affectedRelationships: ReportRelationship[] = [...propagation.affectedRelationships]
    .sort(compareKeys)
    .map((key) => {
      const r = relationships.get(key);
      if (!r) throw new Error(`Relationship ${key} is not in the world the report was built from.`);
      return {
        key,
        type: r.type,
        typeLabel: r.typeLabel,
        source: r.source,
        destination: r.destination,
      };
    });

  const dependencyPaths: ReportPath[] = [...propagation.paths]
    .sort((a, b) => compareKeys(a[0], b[0]))
    .map(([target, p]) => ({
      target,
      entities: [...p.entities],
      relationships: [...p.relationships],
    }));

  const retainsUpstreamPath = [...alternatives.retainsUpstreamPath]
    .sort((a, b) => compareKeys(a[0], b[0]))
    .map(([key, retains]) => ({ key, retains }));
  const substitutes: ReportSubstitute[] = alternatives.substitutes
    .map((s) => ({
      disrupted: s.disrupted,
      downstream: s.downstream,
      candidates: [...s.candidates].sort(compareKeys),
    }))
    .sort(
      (a, b) => compareKeys(a.disrupted, b.disrupted) || compareKeys(a.downstream, b.downstream),
    );

  const counts: ReportCounts = {
    disrupted: disrupted.length,
    unknownDisrupted: propagation.unknownDisrupted.length,
    affectedEntities: affected.length,
    affectedRelationships: affectedRelationships.length,
    dependencyPaths: dependencyPaths.length,
  };

  return {
    scenarioId: input.scenarioId,
    generatedAt: input.generatedAt,
    dataset: {
      name: world.name,
      datasetHash: world.datasetHash ?? null,
      isSynthetic: world.isSynthetic,
    },
    summary: { counts, sentences: summarySentences(counts) },
    disruptionType: 'set_state offline',
    disrupted,
    unknownDisrupted: [...propagation.unknownDisrupted],
    assumptions: REPORT_ASSUMPTIONS,
    flowTypes: [...propagation.flowTypes].sort(compareKeys),
    affectedByType: groups,
    affectedRelationships,
    dependencyPaths,
    alternatives: {
      retainsUpstreamPath,
      substitutes,
      statement: alternatives.statement,
    },
    networkChanges: [
      {
        label: REACHABLE_FROM_SOURCE_LABEL,
        explanation: REACHABLE_FROM_SOURCE_EXPLANATION,
        ...diff.sourceReachable,
      },
      {
        label: CONNECTED_GROUPS_LABEL,
        explanation: CONNECTED_GROUPS_EXPLANATION,
        ...diff.weakComponents,
      },
    ],
    limitations: buildLimitations({
      excludedTypes: excludedTypeLabels(world.relationships, propagation.flowTypes),
      isSynthetic: world.isSynthetic,
    }),
    glossary: GLOSSARY,
  };
}
