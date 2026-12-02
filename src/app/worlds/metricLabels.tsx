import { useId } from 'react';

/** Metric names shared by the Lab summary and the Explorer diff table. Both read ScenarioDiff. */
export const REACHABLE_FROM_SOURCE_LABEL = 'Entities reachable from a source';
export const CONNECTED_GROUPS_LABEL = 'Connected groups';
export const CONNECTED_GROUPS_EXPLANATION =
  'Connected groups are calculated using weakly connected components: relationship direction is ignored when grouping entities.';

/** "Connected groups" with an explanation that shows on hover and keyboard focus and is announced. */
export function ConnectedGroupsLabel() {
  const id = useId();
  return (
    <span className="group relative inline-block">
      <span
        tabIndex={0}
        aria-describedby={id}
        className="cursor-help underline decoration-dotted underline-offset-2"
        data-testid="connected-groups-label"
      >
        {CONNECTED_GROUPS_LABEL}
      </span>
      <span
        id={id}
        role="tooltip"
        data-testid="connected-groups-tooltip"
        className="invisible absolute left-0 top-full z-10 mt-1 w-64 rounded border border-border bg-bg p-2 text-xs font-normal text-fg shadow group-focus-within:visible group-hover:visible"
      >
        {CONNECTED_GROUPS_EXPLANATION}
      </span>
    </span>
  );
}
