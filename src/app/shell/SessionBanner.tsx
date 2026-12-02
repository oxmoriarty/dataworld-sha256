import { CloudOff, WifiOff } from 'lucide-react';
import { useOptionalSessionStore } from '../../state';
import { createSessionStore, type SessionState } from '../../state/session';
import { useStoreSelector } from '../../state/useStoreSelector';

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
  if (kind === 'none') return null;
  const Icon = kind === 'cloud' ? CloudOff : WifiOff;
  return (
    <p
      role="status"
      className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2 text-sm font-medium"
    >
      <Icon aria-hidden="true" size={16} />
      {kind === 'cloud'
        ? 'Cloud unavailable. You stay signed in and keep working with data on this device. Sign-in checks resume when the service is back.'
        : 'You are offline. You stay signed in and keep working with data on this device. Sign-in checks resume when you are back online.'}
    </p>
  );
}
