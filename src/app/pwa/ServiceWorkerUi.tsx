import { useEffect, useSyncExternalStore } from 'react';
import { useSessionStore, useStoreSelector } from '../../state';
import { serviceWorkerClient } from './index';
import type { ServiceWorkerClient } from './serviceWorkerClient';

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/** Shown while offline. It never implies that user data is available. */
export function OfflineNotice() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <p role="status" className="bg-surface-subtle border-b border-border text-fg px-4 py-2 text-sm">
      You are offline. Only the public pages are available. Signing in needs a connection.
    </p>
  );
}

/** Lets the user choose when to update. Never reloads by itself. */
export function UpdatePrompt({ client }: { client: ServiceWorkerClient }) {
  const ready = useStoreSelector(client.updates, (s) => s.updateReady);
  if (!ready) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-surface-subtle text-fg flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-sm"
    >
      <span>
        A new version of Data World is available. Updating reloads the page, so save your work
        first.
      </span>
      <button
        type="button"
        className="bg-accent text-fg-inverse rounded-md px-3 py-1"
        onClick={client.applyUpdate}
      >
        Update now
      </button>
      <button
        type="button"
        className="rounded-md border border-border px-3 py-1"
        onClick={client.dismissUpdate}
      >
        Later
      </button>
    </div>
  );
}

/** Reports the session state to the worker. Only the authenticated flag is sent. */
function SessionAnnouncer({ client }: { client: ServiceWorkerClient }) {
  const store = useSessionStore();
  const authenticated = useStoreSelector(
    store,
    (s) => s.status === 'authenticated' || s.status === 'authenticated-offline',
  );
  useEffect(() => {
    client.setAuthenticated(authenticated);
  }, [client, authenticated]);
  return null;
}

export function ServiceWorkerUi() {
  return (
    <>
      <OfflineNotice />
      {serviceWorkerClient ? (
        <>
          <SessionAnnouncer client={serviceWorkerClient} />
          <UpdatePrompt client={serviceWorkerClient} />
        </>
      ) : null}
    </>
  );
}
