/**
 * Glossary and metric labels shared by the impact report and the UI (R-7.1 AC2). Every term has a
 * one-line explanation. Wording states connectivity facts only.
 */

export const REACHABLE_FROM_SOURCE_LABEL = 'Entities reachable from a source';
export const CONNECTED_GROUPS_LABEL = 'Connected groups';
export const CONNECTED_GROUPS_EXPLANATION =
  'Connected groups are calculated using weakly connected components: relationship direction is ignored when grouping entities.';
export const REACHABLE_FROM_SOURCE_EXPLANATION =
  'The number of entities that can be reached by following relationships downstream from an entity that has no incoming relationship.';

export interface GlossaryEntry {
  readonly term: string;
  readonly explanation: string;
}

/** Ordered as the terms are first met in the report. */
export const GLOSSARY: readonly GlossaryEntry[] = [
  { term: 'Entity', explanation: 'A named item in the dataset, such as a site or a part.' },
  {
    term: 'Relationship',
    explanation: 'A directed link from one entity to another, with a type.',
  },
  {
    term: 'Flow type',
    explanation:
      'A relationship type that the scenario follows downstream from a disrupted entity.',
  },
  {
    term: 'Disrupted entity',
    explanation: 'An entity that the scenario sets to offline.',
  },
  {
    term: 'Affected entity',
    explanation: 'An entity that can be reached downstream from a disrupted entity.',
  },
  {
    term: 'Hop',
    explanation: 'One relationship followed from one entity to the next.',
  },
  {
    term: 'Dependency path',
    explanation:
      'The shortest chain of relationships from a disrupted entity to an affected entity.',
  },
  {
    term: 'Retains upstream path',
    explanation:
      'An affected entity that can still be reached from a source entity without passing through a disrupted entity.',
  },
  {
    term: 'Substitute',
    explanation:
      'Another entity of the same type as a disrupted entity that also has a relationship into the same downstream entity.',
  },
  { term: REACHABLE_FROM_SOURCE_LABEL, explanation: REACHABLE_FROM_SOURCE_EXPLANATION },
  { term: CONNECTED_GROUPS_LABEL, explanation: CONNECTED_GROUPS_EXPLANATION },
];
