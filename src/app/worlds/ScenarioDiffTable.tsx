import { ConnectedGroupsLabel, REACHABLE_FROM_SOURCE_LABEL } from './metricLabels';
import type { ScenarioDiff } from '../../core/simulation';

/** Rows shown in a list before the rest is summarised as a count. */
const LIST_LIMIT = 100;

interface Named {
  readonly key: string;
  readonly name?: string;
}

const STATE_TEXT = { offline: 'disrupted (offline)', affected: 'affected' } as const;

/**
 * The R-6.5 AC2 compare table. Connectivity wording only; the limitations block is shown by the
 * caller.
 */
export function ScenarioDiffTable({
  diff,
  entities,
  idPrefix,
}: {
  diff: ScenarioDiff;
  entities: readonly Named[];
  idPrefix: string;
}) {
  const names = new Map(entities.map((e) => [e.key, e.name]));
  const label = (key: string): string => {
    const name = names.get(key);
    return name === undefined ? key : `${name} (${key})`;
  };
  const changed = diff.entitiesChangedState;
  const relationships = diff.affectedRelationships;
  return (
    <div className="space-y-3" data-testid="diff-table">
      <table className="border-collapse text-left">
        <caption className="pb-1 text-left font-medium">
          Original compared with simulated, connectivity only
        </caption>
        <thead>
          <tr>
            <th scope="col" className="border border-border px-2 py-1">
              Measure
            </th>
            <th scope="col" className="border border-border px-2 py-1">
              Original
            </th>
            <th scope="col" className="border border-border px-2 py-1">
              Simulated
            </th>
          </tr>
        </thead>
        <tbody>
          {/* Original is the baseline, so it has no changed entities and no affected relationships
              by definition. Those two Original cells are therefore a literal 0. */}
          <tr>
            <th scope="row" className="border border-border px-2 py-1 font-normal">
              Entities changed state
            </th>
            <td className="border border-border px-2 py-1" data-testid="diff-changed-before">
              0
            </td>
            <td className="border border-border px-2 py-1" data-testid="diff-changed-after">
              {changed.length}
            </td>
          </tr>
          <tr>
            <th scope="row" className="border border-border px-2 py-1 font-normal">
              Relationships affected
            </th>
            <td className="border border-border px-2 py-1" data-testid="diff-rels-before">
              0
            </td>
            <td className="border border-border px-2 py-1" data-testid="diff-rels-after">
              {diff.affectedRelationshipCount}
            </td>
          </tr>
          <tr>
            <th scope="row" className="border border-border px-2 py-1 font-normal">
              {REACHABLE_FROM_SOURCE_LABEL}
            </th>
            <td className="border border-border px-2 py-1" data-testid="diff-reach-before">
              {diff.sourceReachable.before}
            </td>
            <td className="border border-border px-2 py-1" data-testid="diff-reach-after">
              {diff.sourceReachable.after}
            </td>
          </tr>
          <tr>
            <th scope="row" className="border border-border px-2 py-1 font-normal">
              <ConnectedGroupsLabel />
            </th>
            <td className="border border-border px-2 py-1" data-testid="diff-groups-before">
              {diff.weakComponents.before}
            </td>
            <td className="border border-border px-2 py-1" data-testid="diff-groups-after">
              {diff.weakComponents.after}
            </td>
          </tr>
        </tbody>
      </table>
      {changed.length === 0 ? (
        <p>No entity changed state.</p>
      ) : (
        <table className="border-collapse text-left" data-testid="diff-changed">
          <caption className="pb-1 text-left font-medium">Entities that changed state</caption>
          <thead>
            <tr>
              <th scope="col" className="border border-border px-2 py-1">
                Entity
              </th>
              <th scope="col" className="border border-border px-2 py-1">
                From
              </th>
              <th scope="col" className="border border-border px-2 py-1">
                To
              </th>
            </tr>
          </thead>
          <tbody>
            {changed.slice(0, LIST_LIMIT).map((c) => (
              <tr key={c.key}>
                <th scope="row" className="border border-border px-2 py-1 font-normal">
                  {label(c.key)}
                </th>
                <td className="border border-border px-2 py-1">{c.from}</td>
                <td className="border border-border px-2 py-1">{STATE_TEXT[c.to]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {changed.length > LIST_LIMIT && <p>and {changed.length - LIST_LIMIT} more</p>}
      <div>
        <h3 id={`${idPrefix}-rels`} className="font-medium">
          Relationships affected
        </h3>
        {relationships.length === 0 ? (
          <p>No relationship is affected.</p>
        ) : (
          <ul aria-labelledby={`${idPrefix}-rels`} className="list-disc pl-6">
            {relationships.slice(0, LIST_LIMIT).map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        )}
        {relationships.length > LIST_LIMIT && <p>and {relationships.length - LIST_LIMIT} more</p>}
      </div>
    </div>
  );
}
