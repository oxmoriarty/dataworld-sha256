import { useId, useState } from 'react';
import type { WorldSummary } from '../../core/model/types';
import { deleteWorldWithFiles } from '../../services/storage/worldDeletion';
import {
  ACCOUNT_UNAFFECTED,
  ON_CHAIN_NOTICE,
  deleteWorldText,
} from '../../services/storage/deletionWording';
import { isSessionOnlyWorld } from '../../services/worlds/sessionOverlay';
import { saveSampleCopy } from '../../services/worlds/saveSampleCopy';
import { capacityActions, useStoreSelector, worldActions, type ProtectedStores } from '../../state';
import { secondaryButtonClass } from '../public/FormField';
import { LocationBadge, SyntheticLabel } from './LocationBadge';

type Action =
  | { readonly kind: 'rename'; readonly id: string }
  | { readonly kind: 'delete'; readonly id: string; readonly events: number | null };

const RENAME_FAILED = 'The name could not be saved. Nothing was changed. Try again.';

/** Whether a world's rows (and kept files) are in the cloud, as the location says. */
const inCloud = (location: string): boolean =>
  location === 'cloud-synced' || location === 'cloud-pending';

function RenameForm({
  stores,
  summary,
  onDone,
}: {
  stores: ProtectedStores;
  summary: WorldSummary;
  onDone: (message: string | null) => void;
}) {
  const id = useId();
  const [name, setName] = useState(summary.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const trimmed = name.trim();
    if (trimmed === '' || Array.from(trimmed).length > 120) {
      setError('Enter a name of 1 to 120 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await stores.repositories.worlds.updateWorldMetadata(
        summary.id,
        { name: trimmed },
        summary.revision,
      );
      if (result.ok) {
        worldActions.updateSummary(stores.world, result.value);
        onDone(`The world is now called “${result.value.name}”.`);
      } else if (result.error.kind === 'conflict') {
        setError('This world was changed since it was loaded. Reload the page and try again.');
      } else if (result.error.kind === 'validation') {
        setError('Enter a name of 1 to 120 characters.');
      } else {
        setError(RENAME_FAILED);
      }
    } catch {
      // A repository that throws instead of returning an error. No raw message is shown.
      setError(RENAME_FAILED);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="group" aria-label={`Rename ${summary.name}`} className="space-y-2 pt-2">
      <label htmlFor={id} className="block text-sm font-medium">
        New name for {summary.name}
      </label>
      <input
        id={id}
        value={name}
        maxLength={240}
        aria-invalid={error !== null}
        className="block w-full rounded-md border border-border bg-surface px-2 py-1 text-fg"
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      {error ? (
        <p role="alert" className="text-sm font-medium">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={busy}
          onClick={() => void save()}
        >
          Save name
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={busy}
          onClick={() => {
            onDone(null);
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function DeleteConfirm({
  stores,
  summary,
  location,
  events,
  onDone,
}: {
  stores: ProtectedStores;
  summary: WorldSummary;
  location: string;
  events: number | null;
  onDone: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cloudFiles = inCloud(location) ? stores.cloud?.sourceFiles : undefined;

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await deleteWorldWithFiles(
        { worlds: stores.repositories.worlds, ...(cloudFiles ? { files: cloudFiles } : {}) },
        summary.id,
      );
      if (!result.ok) {
        setError(
          result.error.filesRemoved > 0
            ? 'The world was not deleted. Its stored original files were already removed. Try again. ' +
                ACCOUNT_UNAFFECTED
            : 'The world was not deleted. Nothing was changed. Try again. ' + ACCOUNT_UNAFFECTED,
        );
        return;
      }
      worldActions.removeWorld(stores.world, summary.id);
      const r = result.value;
      // A removal the platform refused at its limit is reported with the kind it gave, so the
      // banner says why. A refusal without a kind counts as `service`, as elsewhere.
      const capacityKind = r.capacityKind ?? 'service';
      if (r.capacity) capacityActions.report(stores.capacity, capacityKind, { deletion: true });
      const notes: string[] = [`“${summary.name}” was deleted. ${ACCOUNT_UNAFFECTED}`];
      if (r.orphans.length > 0 || r.listingFailed) {
        notes.push(
          r.capacity
            ? capacityKind === 'space'
              ? 'Some stored files could not be removed because the cloud storage is full. The project administrator has to free space. They stay until you run Check stored files in Account.'
              : 'Some stored files could not be removed because the cloud service is restricted. The project administrator has to resolve it. They stay until you run Check stored files in Account.'
            : `Some stored files could not be removed (${String(r.orphans.length)} known). Run Check stored files in Account to clean them up.`,
        );
      }
      onDone(notes.join(' '));
    } finally {
      setBusy(false);
    }
  };

  const eventText =
    events === null || events === 0
      ? 'Provenance events are never deleted with a world.'
      : `${String(events)} provenance event${events === 1 ? '' : 's'} recorded for this world ${events === 1 ? 'is' : 'are'} kept.`;

  return (
    <div role="group" aria-label={`Delete ${summary.name}`} className="space-y-2 pt-2">
      <p className="text-sm">
        {deleteWorldText(summary.name, cloudFiles !== undefined)} {eventText} Events stay in your
        account and are listed with no world. {ON_CHAIN_NOTICE} This cannot be undone.{' '}
        {ACCOUNT_UNAFFECTED}
      </p>
      {error ? (
        <p role="alert" className="text-sm font-medium">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={busy}
          onClick={() => void confirm()}
        >
          Delete world
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={busy}
          onClick={() => {
            onDone(null);
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Rename, delete and "Save a copy to my account" for the listed worlds (P16.12). */
export function WorldManager({ stores }: { stores: ProtectedStores }) {
  const worlds = useStoreSelector(stores.world, (s) => s.worlds);
  const status = useStoreSelector(stores.world, (s) => s.status);
  const [action, setAction] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copying, setCopying] = useState<string | null>(null);
  const [copied, setCopied] = useState<ReadonlySet<string>>(new Set());
  const [reloading, setReloading] = useState(false);

  const finish = (text: string | null) => {
    setAction(null);
    if (text !== null) setMessage(text);
  };

  const askDelete = async (id: string) => {
    setMessage(null);
    let events: number | null = null;
    try {
      const listed = await stores.repositories.provenance.listEvents({ worldId: id });
      // Records that failed their integrity check are kept too, so they count.
      if (listed.ok) events = listed.value.events.length + listed.value.failed.length;
    } catch {
      events = null;
    }
    setAction({ kind: 'delete', id, events });
  };

  const copySample = async (id: string) => {
    if (!stores.cloud) return;
    setCopying(id);
    setMessage(null);
    try {
      const result = await saveSampleCopy(
        {
          source: stores.repositories.worlds,
          // On a device-synced build the copy is saved on the device and queued; otherwise it goes
          // straight to the account.
          cloud: stores.deviceSync ? stores.repositories.worlds : stores.cloud.worlds,
        },
        id,
      );
      if (result.ok) {
        const { entities, relationships, ...summary } = result.value;
        worldActions.addWorld(
          stores.world,
          { ...summary, entityCount: entities.length, relationshipCount: relationships.length },
          stores.deviceSync ? 'device-queued' : 'cloud-synced',
        );
        setCopied((s) => new Set(s).add(id));
        setMessage(
          stores.deviceSync
            ? `A copy of the sample was saved on this device as “${result.value.name}”. It will sync to your account.`
            : `A copy of the sample was saved to your account as “${result.value.name}”.`,
        );
      } else {
        setMessage(
          stores.deviceSync
            ? 'The copy was not saved. The sample is still open here. Try again.'
            : 'The copy was not saved to your account. The sample is still open here. Try again.',
        );
      }
    } finally {
      setCopying(null);
    }
  };

  const reload = async () => {
    if (!stores.reloadCloudWorlds) return;
    setReloading(true);
    try {
      await stores.reloadCloudWorlds();
    } finally {
      setReloading(false);
    }
  };

  return (
    <div role="region" className="space-y-2 border-t border-border pt-2" aria-label="Manage worlds">
      {status === 'error' && stores.reloadCloudWorlds ? (
        <div role="alert" className="space-y-1 text-sm">
          <p>Your cloud worlds could not be loaded.</p>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={reloading}
            onClick={() => void reload()}
          >
            Try loading again
          </button>
        </div>
      ) : null}
      <ul className="space-y-2">
        {worlds.map((item) => {
          const { summary, location } = item;
          const sample = isSessionOnlyWorld(summary);
          const canCopy = sample && stores.cloud !== null && !copied.has(summary.id);
          return (
            <li key={summary.id} className="space-y-1 rounded-md border border-border p-2">
              <div className="flex flex-wrap items-center gap-1">
                <span className="font-medium">{summary.name}</span>
                <LocationBadge location={location} />
                {summary.isSynthetic ? <SyntheticLabel /> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  aria-label={`Rename ${summary.name}`}
                  onClick={() => {
                    setMessage(null);
                    setAction({ kind: 'rename', id: summary.id });
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  aria-label={`Delete ${summary.name}`}
                  onClick={() => void askDelete(summary.id)}
                >
                  Delete
                </button>
                {canCopy ? (
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={copying !== null}
                    aria-busy={copying === summary.id}
                    onClick={() => void copySample(summary.id)}
                  >
                    {copying === summary.id ? 'Saving a copy' : 'Save a copy to my account'}
                  </button>
                ) : null}
              </div>
              {action?.kind === 'rename' && action.id === summary.id ? (
                <RenameForm stores={stores} summary={summary} onDone={finish} />
              ) : null}
              {action?.kind === 'delete' && action.id === summary.id ? (
                <DeleteConfirm
                  stores={stores}
                  summary={summary}
                  location={location}
                  events={action.events}
                  onDone={finish}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <div role="status">{message ? <p className="text-sm font-medium">{message}</p> : null}</div>
    </div>
  );
}
