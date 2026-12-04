import { TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ConflictChoice, ConflictView } from '../../services/sync/conflicts';
import {
  createSyncStore,
  useOptionalProtectedStores,
  useStoreSelector,
  type ProtectedStores,
} from '../../state';
import { secondaryButtonClass } from '../public/FormField';

const EMPTY_SYNC = createSyncStore();

/** What each choice does, said before the user picks it (R-17.4 AC1). */
export const CONFLICT_CHOICES = {
  mine: {
    label: 'Keep mine',
    effect:
      'Your changes are sent again on top of the account’s version. Fields you did not change keep the account’s values.',
  },
  cloud: {
    label: 'Use cloud version',
    effect: 'Your changes on this device are dropped and this device takes the account’s version.',
  },
  both: {
    label: 'Keep both',
    effect:
      'Your version is saved as a new scenario (“my copy”) and the original takes the account’s version.',
  },
} as const;

export function conflictIntro(view: Pick<ConflictView, 'subject' | 'name'>): string {
  const what = view.subject === 'world' ? 'world' : 'scenario';
  return `The ${what} “${view.name}” was changed on another device while you also changed it here. Your changes were not sent. Choose which version to keep.`;
}

/** One held world or scenario with both versions and the choices. */
export function ConflictDialog({
  view,
  busy,
  failure,
  onChoose,
}: {
  view: ConflictView;
  busy: boolean;
  failure: string | null;
  onChoose: (choice: ConflictChoice) => void;
}) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [view.seq]);
  const choices: ConflictChoice[] = view.canKeepBoth
    ? ['mine', 'cloud', 'both']
    : ['mine', 'cloud'];
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="bg-surface text-fg w-full max-w-prose space-y-3 rounded-md border border-border p-4"
      data-testid="conflict-dialog"
    >
      <h2
        id={titleId}
        ref={heading}
        tabIndex={-1}
        className="flex items-center gap-2 text-lg font-semibold"
      >
        <TriangleAlert aria-hidden="true" size={18} />
        {view.subject === 'world'
          ? 'World changed in your account'
          : 'Scenario changed in your account'}
      </h2>
      <p>{conflictIntro(view)}</p>
      <table className="w-full text-left text-sm">
        <caption className="sr-only">This device compared with your account</caption>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">This device</th>
            <th scope="col">Your account</th>
          </tr>
        </thead>
        <tbody>
          {view.fields.map((f) => (
            <tr key={f.label} data-differs={f.differs}>
              <th scope="row">{f.label}</th>
              <td>{f.mine}</td>
              <td>{f.cloud}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="space-y-1 text-sm">
        {choices.map((choice) => (
          <li key={choice}>
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy}
              onClick={() => {
                onChoose(choice);
              }}
            >
              {CONFLICT_CHOICES[choice].label}
            </button>{' '}
            <span>{CONFLICT_CHOICES[choice].effect}</span>
          </li>
        ))}
      </ul>
      {failure ? <p role="alert">{failure}</p> : null}
    </div>
  );
}

function failureText(reason: string): string {
  return reason === 'copy_failed'
    ? 'Your version could not be saved as a copy, so nothing was changed.'
    : 'This could not be settled now. Nothing was changed. Try again.';
}

/** Shows the held records one at a time, oldest first, until none is left. */
export function SyncConflicts() {
  const stores = useOptionalProtectedStores();
  const attention = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.attentionOperations);
  const [views, setViews] = useState<readonly ConflictView[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const outbox = stores?.outbox ?? null;
  useEffect(() => {
    let live = true;
    void (outbox?.conflicts() ?? Promise.resolve([])).then((found) => {
      if (live) setViews(found);
    });
    return () => {
      live = false;
    };
  }, [outbox, attention]);
  const first = views[0];
  if (!stores || !outbox || !first) return null;
  const choose = (choice: ConflictChoice): void => {
    setBusy(true);
    setFailure(null);
    void resolve(stores, first, choice).then((message) => {
      setBusy(false);
      setFailure(message);
    });
  };
  return (
    <section className="mx-auto max-w-6xl px-4 py-2 text-sm" aria-label="Changes that conflict">
      <ConflictDialog view={first} busy={busy} failure={failure} onChoose={choose} />
    </section>
  );
}

async function resolve(
  stores: ProtectedStores,
  view: ConflictView,
  choice: ConflictChoice,
): Promise<string | null> {
  const result = await stores.outbox?.resolveConflict(view.seq, choice, view.cloudRevision);
  return result?.ok === true
    ? null
    : failureText(result?.ok === false ? result.reason : 'unavailable');
}
