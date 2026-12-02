/**
 * Lean view model of a scenario run for the Explorer (R-4.8). Pure, no React. It only repeats the
 * sets of the result, so the keys that are styled are exactly the keys the result names.
 */
import type { ScenarioResult } from '../../core/simulation';
import type { ScenarioNodeState } from './types';

export interface ScenarioStyling {
  /** Disrupted entity keys. */
  readonly disrupted: ReadonlySet<string>;
  /** Every affected entity key, including those that still have a path. */
  readonly affected: ReadonlySet<string>;
  /** Affected entities that are still reachable from a source entity without a disrupted one. */
  readonly retains: ReadonlySet<string>;
  /** Flow relationships whose source is disrupted or affected. */
  readonly affectedEdges: ReadonlySet<string>;
}

export function scenarioStyling(result: ScenarioResult): ScenarioStyling {
  const { propagation, alternatives } = result;
  const retains = new Set<string>();
  for (const [key, keeps] of alternatives.retainsUpstreamPath) {
    if (keeps && propagation.affected.includes(key)) retains.add(key);
  }
  return {
    disrupted: new Set(propagation.disrupted),
    affected: new Set(propagation.affected),
    retains,
    affectedEdges: new Set(propagation.affectedRelationships),
  };
}

/** The state of one entity. An entity outside every set keeps its baseline look. */
export function scenarioNodeState(styling: ScenarioStyling, key: string): ScenarioNodeState {
  if (styling.disrupted.has(key)) return 'disrupted';
  if (styling.retains.has(key)) return 'retains';
  if (styling.affected.has(key)) return 'affected';
  return 'baseline';
}
