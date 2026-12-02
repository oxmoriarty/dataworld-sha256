import { useRef, useState } from 'react';
import { useLogout } from './SessionActionsContext';
import type { LogoutScope } from '../../services/auth';

const BASE =
  'inline-flex min-h-9 items-center rounded-md border px-3 text-sm font-medium disabled:opacity-60';
const TONES = {
  /** On the dark header. */
  'on-dark': `${BASE} border-border-on-dark text-fg-inverse hover:bg-canvas-700`,
  /** On the light page surface of the Account page. */
  'on-light': `${BASE} border-border bg-surface text-fg`,
} as const;

/**
 * Sign out of this device (scope `local`) and sign out of every device (scope `global`, after a
 * confirmation). Both scopes are always passed explicitly. The header uses the default dark tone
 * and the Account page uses `on-light`, so both places offer the same two actions.
 * It only ends the session. Clearing local data is a separate task.
 */
export function LogoutControls({ tone = 'on-dark' }: { tone?: keyof typeof TONES }) {
  const buttonClass = TONES[tone];
  const logout = useLogout();
  const [pending, setPending] = useState<LogoutScope | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useRef(false);

  const run = async (scope: LogoutScope) => {
    if (busy.current) return;
    busy.current = true;
    setPending(scope);
    setFailure(null);
    try {
      const result = await logout(scope);
      if (result.ok) setConfirming(false);
      else setFailure(result.error.message);
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  const disabled = pending !== null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={buttonClass}
        disabled={disabled}
        onClick={() => void run('local')}
      >
        {pending === 'local' ? 'Signing out' : 'Sign out'}
      </button>
      {confirming ? (
        <div
          role="group"
          aria-label="Confirm sign out of all devices"
          className="flex flex-wrap gap-2"
        >
          <span className="self-center text-sm">Sign out everywhere, including other devices?</span>
          <button
            type="button"
            className={buttonClass}
            disabled={disabled}
            onClick={() => void run('global')}
          >
            {pending === 'global'
              ? 'Signing out of all devices'
              : 'Confirm sign out of all devices'}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={disabled}
            onClick={() => {
              setConfirming(false);
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={buttonClass}
          disabled={disabled}
          onClick={() => {
            setConfirming(true);
          }}
        >
          Sign out of all devices
        </button>
      )}
      {pending !== null ? (
        <p role="status" className="sr-only">
          Signing out
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="text-sm font-medium">
          {failure}
        </p>
      ) : null}
    </div>
  );
}
