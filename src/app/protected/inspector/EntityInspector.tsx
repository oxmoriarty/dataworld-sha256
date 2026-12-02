import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { COLLAPSE_LIMIT, type InspectorModel } from './inspectorModel';

interface Props {
  /** `null` when nothing is selected. */
  readonly model: InspectorModel | null;
  readonly onSelect: (key: string) => void;
  /** True when the entity is not shown on the canvas (its type is filtered out). */
  readonly isHidden?: (key: string) => boolean;
}

function Section({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count?: number;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-1">
      <h4 id={id} className="text-sm font-semibold">
        {title}
        {count !== undefined && <span className="font-normal text-fg-muted"> ({count})</span>}
      </h4>
      {children}
    </section>
  );
}

function Empty({ children }: { readonly children: ReactNode }) {
  return (
    <p data-testid="empty-state" className="text-sm text-fg-muted">
      {children}
    </p>
  );
}

/** A list of buttons, collapsed to COLLAPSE_LIMIT rows with a "show all" toggle. */
function CollapsibleList<T>({
  label,
  items,
  rowKey,
  render,
  resetKey,
}: {
  /** Collapse state applies to this key only, so it resets when the selection changes. */
  readonly resetKey: string;
  readonly label: string;
  readonly items: readonly T[];
  readonly rowKey: (item: T) => string;
  readonly render: (item: T) => ReactNode;
}) {
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const all = expandedFor === resetKey;
  const long = items.length > COLLAPSE_LIMIT;
  const shown = long && !all ? items.slice(0, COLLAPSE_LIMIT) : items;
  return (
    <>
      <ul aria-label={label} className="divide-y divide-border rounded-md border border-border">
        {shown.map((item) => (
          <li key={rowKey(item)}>{render(item)}</li>
        ))}
      </ul>
      {long && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => {
            setExpandedFor((k) => (k === resetKey ? null : resetKey));
          }}
          className="text-sm underline focus-visible:outline-2"
        >
          {all ? 'Show fewer' : `Show all ${String(items.length)}`}
        </button>
      )}
    </>
  );
}

const ROW_BUTTON =
  'flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-[-2px]';

/** Entity inspector (R-5.1). Every imported string is a React text child, never HTML. */
export function EntityInspector({ model, onSelect, isHidden }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const refocus = useRef(false);
  const modelKey = model?.key;
  // A row activation changes the selection under the focused button. Move focus to the
  // panel heading so keyboard users keep their place instead of dropping to the page body.
  useEffect(() => {
    if (refocus.current) {
      refocus.current = false;
      heading.current?.focus();
    }
  }, [modelKey]);
  const choose = (key: string) => {
    refocus.current = true;
    onSelect(key);
  };
  if (!model) {
    return (
      <aside aria-label="Entity inspector" data-testid="inspector" className="space-y-2">
        <h3 className="text-lg font-semibold">Inspector</h3>
        <p className="text-sm text-fg-muted">Select an entity to see its details.</p>
      </aside>
    );
  }
  return (
    <aside
      aria-label="Entity inspector"
      data-testid="inspector"
      data-entity-key={model.key}
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-offset-2">
        {model.name}
      </h3>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-fg-muted">Id</dt>
        <dd className="break-all" data-testid="inspector-id">
          {model.key}
        </dd>
        <dt className="text-fg-muted">Type</dt>
        <dd>{model.typeLabel}</dd>
        <dt className="text-fg-muted">Operational state</dt>
        <dd className="capitalize">{model.operationalState}</dd>
      </dl>
      <Section title="Description">
        {model.description === null ? (
          <Empty>No description.</Empty>
        ) : (
          <p className="whitespace-pre-wrap text-sm">{model.description}</p>
        )}
      </Section>
      <Section title="Attributes" count={model.attributes.length}>
        {model.attributes.length === 0 ? (
          <Empty>No attributes.</Empty>
        ) : (
          <CollapsibleList
            resetKey={model.key}
            label="Attributes"
            items={model.attributes}
            rowKey={(a) => a.name}
            render={(a) => (
              <div className="flex justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-fg-muted">{a.name}</span>
                <span className="break-all">{a.value}</span>
              </div>
            )}
          />
        )}
      </Section>
      {(['incoming', 'outgoing'] as const).map((dir) => {
        const rows = model[dir];
        const title = dir === 'incoming' ? 'Incoming relationships' : 'Outgoing relationships';
        return (
          <Section key={dir} title={title} count={rows.length}>
            {rows.length === 0 ? (
              <Empty>No {dir} relationships.</Empty>
            ) : (
              <CollapsibleList
                resetKey={model.key}
                label={title}
                items={rows}
                rowKey={(r) => r.relationshipKey}
                render={(r) => (
                  <button
                    type="button"
                    className={ROW_BUTTON}
                    disabled={isHidden?.(r.otherKey) === true}
                    onClick={() => {
                      choose(r.otherKey);
                    }}
                  >
                    <span className="font-medium">{r.otherName}</span>
                    <span className="text-xs text-fg-muted">
                      {r.typeLabel}
                      {isHidden?.(r.otherKey) === true ? ' (hidden by filter)' : ''}
                    </span>
                  </button>
                )}
              />
            )}
          </Section>
        );
      })}
      <Section title="Connected entities" count={model.connected.length}>
        {model.connected.length === 0 ? (
          <Empty>No connected entities.</Empty>
        ) : (
          <CollapsibleList
            resetKey={model.key}
            label="Connected entities"
            items={model.connected}
            rowKey={(c) => c.key}
            render={(c) => (
              <button
                type="button"
                className={ROW_BUTTON}
                disabled={isHidden?.(c.key) === true}
                onClick={() => {
                  choose(c.key);
                }}
              >
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-fg-muted">
                  {c.typeLabel}
                  {isHidden?.(c.key) === true ? ' (hidden by filter)' : ''}
                </span>
              </button>
            )}
          />
        )}
      </Section>
      <Section title="Scenario changes">
        <Empty>No scenario is active, so no changes affect this entity.</Empty>
      </Section>
      <Section title="Provenance records">
        <Empty>Provenance records for this entity are not shown yet.</Empty>
      </Section>
    </aside>
  );
}
