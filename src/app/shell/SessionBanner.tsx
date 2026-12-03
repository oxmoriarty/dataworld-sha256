import { CloudOff, Trash2, WifiOff } from 'lucide-react';
import {
  useClearedElsewhereNotice,
  useOptionalProtectedStores,
  useOptionalSessionStore,
} from '../../state';
import { createSessionStore, type SessionState } from '../../state/session';
import { createSyncStore } from '../../state/sync';
import { useStoreSelector } from '../../state/useStoreSelector';

/** Offline text when worlds are kept on this device and synced (sync stage 3). */
export function offlineText(kind: 'offline' | 'cloud', lastSyncedAt: number | null): string {
  const where = kind === 'cloud' ? 'the service is back' : 'you are back online';
  const synced =
    lastSyncedAt === null
      ? 'Nothing has synced on this device yet.'
      : `Last synced ${new Date(lastSyncedAt).toLocaleString()}.`;
  const lead =
    kind === 'cloud'
      ? 'Cloud unavailable. You stay signed in.'
      : 'You are offline. You stay signed in.';
  return `${lead} Changes you make are saved on this device and will sync when ${where}. Worlds already on this device stay available; a world that is not on this device cannot be opened until then. ${synced}`;
}

export const CLEARED_ELSEWHERE_TEXT = 'Local data on this device was cleared in another tab.';

const EMPTY_SYNC = createSyncStore();
const idle = createSessionStore({ status: 'unauthenticated' });

/** One of three outcomes, so the selector result is a stable string. */
function kindOf(state: SessionState): 'none' | 'offline' | 'cloud' {
  if (state.status !== 'authenticated-offline') return 'none';
  return state.cloudUnavailable ? 'cloud' : 'offline';
}

/**
 * Explains an authenticated-offline session. The user stays signed in and nothing is cleared.
 * `Cloud unavailable` means the Auth endpoint is reachable but failing, not that the device is offline.
 */
export function SessionBanner() {
  const kind = useStoreSelector(useOptionalSessionStore() ?? idle, kindOf);
  const cleared = useClearedElsewhereNotice();
  const stores = useOptionalProtectedStores();
  const lastSyncedAt = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.lastSyncedAt);
  // The live region stays mounted (empty) so screen readers register it before text is inserted.
  // The Dismiss button sits outside it, so it is not announced with the message.
  const clearedNotice = (
    <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 text-sm font-medium">
      <div
        role="status"
        aria-live="polite"
        className={cleared.visible ? 'flex items-center gap-2 py-2' : undefined}
      >
        {cleared.visible ? (
          <>
            <Trash2 aria-hidden="true" size={16} />
            <p>{CLEARED_ELSEWHERE_TEXT}</p>
          </>
        ) : null}
      </div>
      {cleared.visible ? (
        <button
          type="button"
          className="ml-auto rounded-md border border-border px-2 py-1"
          onClick={() => {
            cleared.dismiss();
            // The button is about to unmount. Keep focus in the page instead of dropping it on body.
            document.getElementById('main')?.focus();
          }}
        >
          Dismiss
        </button>
      ) : null}
    </div>
  );
  if (kind === 'none') return clearedNotice;
  const Icon = kind === 'cloud' ? CloudOff : WifiOff;
  return (
    <>
      {clearedNotice}
      <p
        role="status"
        className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2 text-sm font-medium"
      >
        <Icon aria-hidden="true" size={16} />
        {stores?.deviceSync
          ? offlineText(kind, lastSyncedAt)
          : kind === 'cloud'
            ? 'Cloud unavailable. You stay signed in. Saving needs the service, and what is already open stays viewable. Sign-in checks resume when the service is back.'
            : 'You are offline. You stay signed in. Saving needs a connection, and what is already open stays viewable. Sign-in checks resume when you are back online.'}
      </p>
    </>
  );
}
