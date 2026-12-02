import {
  CONNECTED_GROUPS_EXPLANATION,
  CONNECTED_GROUPS_LABEL,
  REACHABLE_FROM_SOURCE_LABEL,
} from '../../core/report';
import { GlossaryTerm } from './GlossaryTerm';

// Metric names shared by the Lab summary and the Explorer diff table. Both read ScenarioDiff.
export { CONNECTED_GROUPS_EXPLANATION, CONNECTED_GROUPS_LABEL, REACHABLE_FROM_SOURCE_LABEL };

/** "Connected groups" with an explanation that shows on hover and keyboard focus and is announced. */
export function ConnectedGroupsLabel() {
  return (
    <GlossaryTerm
      term={CONNECTED_GROUPS_LABEL}
      explanation={CONNECTED_GROUPS_EXPLANATION}
      testIdPrefix="connected-groups"
    />
  );
}
