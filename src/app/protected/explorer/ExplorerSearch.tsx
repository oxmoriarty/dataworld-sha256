import { useId, useMemo, useState } from 'react';
import { searchEntities, type SearchableEntity } from '../../../adapters/flow';
import { useDebouncedValue } from './useDebouncedValue';

export const SEARCH_DEBOUNCE_MS = 150;

interface Props {
  readonly entities: readonly SearchableEntity[];
  readonly onChoose: (key: string) => void;
}

/** Entity search with a results list (R-4.5). Each result is a button, so it is keyboard operable. */
export function ExplorerSearch({ entities, onChoose }: Props) {
  const inputId = useId();
  const [text, setText] = useState('');
  const query = useDebouncedValue(text, SEARCH_DEBOUNCE_MS);
  const outcome = useMemo(() => searchEntities(entities, query), [entities, query]);
  const active = query.trim() !== '' && query === text;

  return (
    <div className="space-y-2" data-testid="explorer-search">
      <label htmlFor={inputId} className="block text-sm font-medium">
        Search entities
      </label>
      <input
        id={inputId}
        type="search"
        value={text}
        autoComplete="off"
        placeholder="Name, id or type"
        onChange={(ev) => {
          setText(ev.target.value);
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            ev.stopPropagation();
            if (text !== '') setText('');
          }
        }}
        className="w-full max-w-md rounded-md border border-border bg-surface px-3 py-2 text-sm"
      />
      <div role="status" aria-live="polite" className="text-sm text-fg-muted">
        {active && outcome.total === 0 && `No entities match "${query.trim()}".`}
        {active &&
          outcome.total > 0 &&
          (outcome.total > outcome.results.length
            ? `Showing ${String(outcome.results.length)} of ${String(outcome.total)} matches.`
            : `${String(outcome.total)} ${outcome.total === 1 ? 'match' : 'matches'}.`)}
      </div>
      {active && outcome.results.length > 0 && (
        <ul
          aria-label="Search results"
          className="max-h-56 max-w-md divide-y divide-border overflow-auto rounded-md border border-border bg-surface"
        >
          {outcome.results.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                onClick={() => {
                  onChoose(r.key);
                }}
                className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
              >
                <span className="font-medium">{r.name}</span>
                <span className="text-xs text-fg-muted">
                  {r.typeLabel} · {r.key}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
