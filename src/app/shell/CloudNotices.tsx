import { Info, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CAPACITY_ACTION_LABELS, capacityMessage } from '../../services/capacity/capacityMessage';
import type { AppNotice } from '../../services/cloud/notices';
import {
  capacityActions,
  useOptionalProtectedStores,
  useStoreSelector,
  type ProtectedStores,
} from '../../state';
import { Link } from '../router/Link';
import { secondaryButtonClass } from '../public/FormField';

/** At most this many administrator notices are shown at once, newest first. */
const MAX_NOTICES = 3;

function CapacityNotice({ stores }: { stores: ProtectedStores }) {
  const blocked = useStoreSelector(stores.capacity, (s) => s.blocked);
  const [retrying, setRetrying] = useState(false);
  if (!blocked) return null;
  // With device sync a refused write is still saved on this device and queued. A refused deletion
  // is an online action that was not done.
  const message = capacityMessage({
    kind: blocked.kind,
    deletionRefused: blocked.deletionRefused,
    workKeptOnDevice: stores.deviceSync && !blocked.deletionRefused,
  });

  const retry = async () => {
    setRetrying(true);
    try {
      // Retry clears the notice and syncs again (device sync), or checks the cloud (otherwise).
      // If the platform is still full the next refusal brings the notice back.
      capacityActions.clear(stores.capacity);
      await stores.reloadCloudWorlds?.();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div role="alert" className="mx-auto max-w-6xl space-y-2 px-4 py-2 text-sm">
      <p className="flex items-start gap-2 font-medium">
        <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
        <span>{message.text}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {message.actions.map((action) =>
          action === 'retry' ? (
            <button
              key={action}
              type="button"
              className={secondaryButtonClass}
              disabled={retrying}
              onClick={() => void retry()}
            >
              {CAPACITY_ACTION_LABELS[action]}
            </button>
          ) : (
            <Link
              key={action}
              to={action === 'export_backup' ? '/app/backup' : '/app/account'}
              className={secondaryButtonClass}
            >
              {CAPACITY_ACTION_LABELS[action]}
            </Link>
          ),
        )}
      </div>
    </div>
  );
}

const loaded = new WeakMap<ProtectedStores, Promise<readonly AppNotice[]>>();

/** One read of `app_notices` per signed-in session. A failed read shows nothing: notices are advisory. */
function loadNotices(stores: ProtectedStores): Promise<readonly AppNotice[]> {
  const known = loaded.get(stores);
  if (known) return known;
  const pending = (
    stores.cloud?.notices.list() ?? Promise.resolve({ ok: true as const, value: [] })
  )
    .then((r) => (r.ok ? r.value : []))
    .catch(() => []);
  loaded.set(stores, pending);
  return pending;
}

function AppNoticesBanner({ stores }: { stores: ProtectedStores }) {
  const [notices, setNotices] = useState<readonly AppNotice[]>([]);
  useEffect(() => {
    let live = true;
    void loadNotices(stores).then((list) => {
      if (live) setNotices(list);
    });
    return () => {
      live = false;
    };
  }, [stores]);
  if (notices.length === 0) return null;
  const shown = notices.slice(0, MAX_NOTICES);
  return (
    <ul
      aria-label="Notices from the project administrator"
      className="mx-auto max-w-6xl space-y-1 px-4 py-2 text-sm"
    >
      {shown.map((n) => (
        <li key={n.id} className="flex items-start gap-2">
          {n.severity === 'warning' ? (
            <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
          ) : (
            <Info aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
          )}
          <span>
            <span className="font-medium">
              {n.severity === 'warning' ? 'Warning: ' : 'Notice: '}
            </span>
            {n.message}
          </span>
        </li>
      ))}
      {notices.length > shown.length ? (
        <li className="text-fg-muted">{String(notices.length - shown.length)} more notice(s).</li>
      ) : null}
    </ul>
  );
}

/** Capacity notice and administrator notices. Renders nothing without a cloud bundle (unit tests of other views). */
export function CloudNotices() {
  const stores = useOptionalProtectedStores();
  if (!stores?.cloud) return null;
  return (
    <>
      <CapacityNotice stores={stores} />
      <AppNoticesBanner stores={stores} />
    </>
  );
}
