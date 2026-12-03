import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  useOptionalProtectedStores,
  useStoreSelector,
  worldActions,
  type ProtectedStores,
} from '../../state';
import { LocationBadge, SyntheticLabel } from './LocationBadge';
import { WorldSyncState } from './WorldSyncState';
import { WorldManager } from './WorldManager';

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
  const status = useStoreSelector(stores.world, (s) => s.status);
  const [open, setOpen] = useState(false);
  const [managing, setManaging] = useState(false);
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

  // With no worlds the switcher stays an empty chip, unless the cloud list failed and can be retried.
  const retryable = status === 'error' && stores.reloadCloudWorlds !== null;
  // An open list stays open after the last world is deleted, so the result message is not lost.
  if (worlds.length === 0 && !retryable && !open) return <EmptyChip chipClass={chipClass} />;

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
        <div
          id={listId}
          className="absolute left-0 z-10 mt-1 min-w-64 space-y-1 rounded-md border border-border bg-surface p-2 text-fg shadow-lg"
        >
          {worlds.length === 0 ? <p className="px-2 py-1 text-sm">No worlds.</p> : null}
          <ul aria-label="Worlds" className="space-y-1">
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
                    <WorldSyncState worldId={item.summary.id} location={item.location} />
                    {item.summary.isSynthetic && <SyntheticLabel />}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            aria-expanded={managing}
            className="w-full rounded-md px-2 py-1 text-left text-sm font-medium hover:bg-surface-subtle"
            onClick={() => {
              setManaging((v) => !v);
            }}
          >
            Manage worlds
          </button>
          {managing ? <WorldManager stores={stores} /> : null}
        </div>
      )}
    </div>
  );
}
