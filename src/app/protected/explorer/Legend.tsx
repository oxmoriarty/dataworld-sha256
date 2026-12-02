import type { TypeStyle } from './palette';
import { SCENARIO_STATE_STYLES, AFFECTED_EDGE_STROKE } from './scenarioStates';

/** Lists the entity types present in the world with the icon and colour used on the canvas. */
export function Legend({
  styles,
  scenario = false,
}: {
  styles: ReadonlyMap<string, TypeStyle>;
  /** Adds the scenario states while a scenario is shown. */
  scenario?: boolean;
}) {
  return (
    <section aria-label="Legend" className="rounded-md border border-border bg-surface p-3">
      <h2 className="mb-2 text-sm font-semibold">Legend</h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {[...styles.values()].map((s) => (
          <li key={s.entityType} className="flex items-center gap-1.5">
            <s.Icon aria-hidden="true" size={16} color={s.color.ink} />
            <span>{s.label}</span>
          </li>
        ))}
      </ul>
      {scenario && (
        <>
          <h3 className="mb-1 mt-3 text-sm font-semibold">Scenario states</h3>
          <ul data-testid="legend-scenario" className="space-y-1 text-sm">
            {(['disrupted', 'affected', 'retains', 'baseline'] as const).map((state) => {
              const st = SCENARIO_STATE_STYLES[state];
              return (
                <li key={state} className="flex items-center gap-1.5">
                  <st.Icon aria-hidden="true" size={16} color={st.ink} />
                  <span className="font-medium">{st.label}:</span>
                  <span>{st.description}</span>
                </li>
              );
            })}
            <li className="flex items-center gap-1.5">
              <svg aria-hidden="true" width="28" height="8" className="shrink-0">
                <line
                  x1="0"
                  y1="4"
                  x2="28"
                  y2="4"
                  stroke={AFFECTED_EDGE_STROKE}
                  strokeWidth="2.5"
                  strokeDasharray="6 4"
                />
              </svg>
              <span className="font-medium">Affected relationship:</span>
              <span>Starts at a disrupted or affected entity.</span>
            </li>
          </ul>
        </>
      )}
    </section>
  );
}
