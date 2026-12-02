import type { TypeCount, TypeCounts } from '../../../adapters/flow';

interface Props {
  readonly counts: TypeCounts;
  readonly hiddenEntityTypes: ReadonlySet<string>;
  readonly hiddenRelationshipTypes: ReadonlySet<string>;
  readonly onToggleEntityType: (type: string) => void;
  readonly onToggleRelationshipType: (type: string) => void;
  readonly onShowAll: () => void;
}

function Group({
  legend,
  items,
  hidden,
  onToggle,
}: {
  legend: string;
  items: readonly TypeCount[];
  hidden: ReadonlySet<string>;
  onToggle: (type: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {items.map((i) => {
          const isHidden = hidden.has(i.type);
          return (
            <li key={i.type}>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!isHidden}
                  onChange={() => {
                    onToggle(i.type);
                  }}
                />
                <span className={isHidden ? 'text-fg-muted line-through' : undefined}>
                  {i.label} ({i.count})
                </span>
                {isHidden && <span className="text-xs text-fg-muted">hidden</span>}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** Entity and relationship type filters with per-type totals and a Show all reset (R-4.6). */
export function ExplorerFilters({
  counts,
  hiddenEntityTypes,
  hiddenRelationshipTypes,
  onToggleEntityType,
  onToggleRelationshipType,
  onShowAll,
}: Props) {
  const anyHidden = hiddenEntityTypes.size > 0 || hiddenRelationshipTypes.size > 0;
  return (
    <section
      aria-label="Filters"
      data-testid="explorer-filters"
      className="space-y-2 rounded-md border border-border bg-surface p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Filters</h2>
        <button
          type="button"
          disabled={!anyHidden}
          onClick={onShowAll}
          className="rounded-md border border-border px-3 py-1 text-sm disabled:opacity-50"
        >
          Show all
        </button>
      </div>
      <Group
        legend="Entity types"
        items={counts.entityTypes}
        hidden={hiddenEntityTypes}
        onToggle={onToggleEntityType}
      />
      <Group
        legend="Relationship types"
        items={counts.relationshipTypes}
        hidden={hiddenRelationshipTypes}
        onToggle={onToggleRelationshipType}
      />
    </section>
  );
}
