import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  useOptionalProtectedStores,
  useStoreSelector,
  worldActions,
  type ProtectedStores,
} from '../../state';
import { LocationBadge, SyntheticLabel } from './LocationBadge';

/** Header control. Renders the "none selected" chip when there is no protected bundle. */
export function WorldSwitcher({ chipClass }: { chipClass: string }) {
  const stores = useOptionalProtectedStores();
  if (!stores) return <EmptyChip chipClass={chipClass} />;
  return <Switcher stores={stores} chipClass={chipClass} />;
}

function EmptyChip({ chipClass }: { chipClass: string }) {
  return (
    <button type="button" aria-disabled="true" className={chipClass}>
      <span>World: none selected</span>
      <ChevronDown aria-hidden="true" size={16} />
    </button>
  );
}

function Switcher({ stores, chipClass }: { stores: ProtectedStores; chipClass: string }) {
  const worlds = useStoreSelector(stores.world, (s) => s.worlds);
  const activeId = useStoreSelector(stores.world, (s) => s.activeWorldId);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = worlds.find((w) => w.summary.id === activeId);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  if (worlds.length === 0) return <EmptyChip chipClass={chipClass} />;

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={chipClass}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <span>World: {active ? active.summary.name : 'none selected'}</span>
        {active?.summary.isSynthetic && <SyntheticLabel onDark />}
        <ChevronDown aria-hidden="true" size={16} />
      </button>
      {open && (
        <ul
          id={listId}
          aria-label="Worlds"
          className="absolute left-0 z-10 mt-1 min-w-64 space-y-1 rounded-md border border-border bg-surface p-2 text-fg shadow-lg"
        >
          {worlds.map((item) => (
            <li key={item.summary.id}>
              <button
                type="button"
                aria-current={item.summary.id === activeId ? 'true' : undefined}
                className="flex w-full flex-col items-start gap-1 rounded-md px-2 py-1 text-left text-sm hover:bg-surface-subtle aria-[current=true]:bg-surface-subtle"
                onClick={() => {
                  worldActions.selectWorld(stores.world, item.summary.id);
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                <span className="font-medium">{item.summary.name}</span>
                <span className="flex flex-wrap gap-1">
                  <LocationBadge location={item.location} />
                  {item.summary.isSynthetic && <SyntheticLabel />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
