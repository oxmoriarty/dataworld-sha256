import { useId, useRef, useState } from 'react';
import { useOptionalSessionStore, sessionUserId } from '../../state';
import { useConnectionGate } from '../connectivityOnly';
import { useLocalData } from './LocalDataContext';
import {
  BackupExportAction,
  BLOCKED_TEXT,
  hasPendingOperations,
  LocalDataWarnings,
  UnreachableConfirmation,
} from './LocalDataParts';
import { useLogout } from './SessionActionsContext';
import type { LogoutScope } from '../../services/auth';
import type { LocalDataStatus } from '../../services/localData';

const BASE =
  'inline-flex min-h-9 items-center rounded-md border px-3 text-sm font-medium disabled:opacity-60';
/** The dialog sits on the light surface in both tones. */
const BASE_PLAIN = `${BASE} border-border bg-surface text-fg`;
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
 *
 * When this device holds a database of the signed-in user, signing out first asks what happens to
 * it (R-16.5, design 5.8): remove it (the default) or keep it sealed. While the cloud is
 * unreachable the default is to keep it, and removing it needs a separate confirmation. A
 * non-empty outbox is warned about and never discarded without "Log out anyway".
 */
export function LogoutControls({ tone = 'on-dark' }: { tone?: keyof typeof TONES }) {
  const buttonClass = TONES[tone];
  const allGate = useConnectionGate('signOutAll');
  const logout = useLogout();
  const localData = useLocalData();
  const sessionStore = useOptionalSessionStore();
  const [choice, setChoice] = useState<{ scope: LogoutScope; status: LocalDataStatus } | null>(
    null,
  );
  const [keep, setKeep] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const titleId = useId();
  const [pending, setPending] = useState<LogoutScope | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useRef(false);

  const run = async (
    scope: LogoutScope,
    cache?: { keep: boolean; confirmUnreachable: boolean },
  ) => {
    if (busy.current) return;
    busy.current = true;
    setPending(scope);
    setFailure(null);
    try {
      const userId = sessionStore ? sessionUserId(sessionStore.getState()) : null;
      let removed = false;
      if (cache && userId === null) {
        // The session ended while the dialog was open. Nothing is removed, so say so.
        setChoice(null);
        setFailure('Your session already ended, so the data on this device was not removed.');
        return;
      }
      if (cache && userId !== null) {
        // Purge (or seal) first, then end the session (design 5.8).
        if (cache.keep) {
          await localData.seal(userId);
        } else {
          const purged = await localData.purge(userId, {
            confirmCloudUnreachable: cache.confirmUnreachable,
            clearRuntimeCaches: true,
          });
          if (!purged.ok) {
            setFailure(
              purged.reason === 'cloud_unreachable_unconfirmed'
                ? 'The cloud is unreachable. Confirm that cached worlds cannot be downloaded again, or keep the data on this device.'
                : purged.reason === 'blocked'
                  ? `${BLOCKED_TEXT} You are still signed in.`
                  : 'The local data could not be removed. You are still signed in.',
            );
            return;
          }
          removed = true;
        }
      }
      const result = await logout(scope);
      if (result.ok) {
        setConfirming(false);
        setChoice(null);
      } else {
        // The data is purged before the session ends (design 5.8), so say so if the sign-out fails.
        setFailure(
          removed
            ? `${result.error.message} The data on this device was already removed.`
            : result.error.message,
        );
        if (removed) setChoice(null);
      }
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  /** Signs out directly when nothing is stored for this user, otherwise asks about the cache. */
  const begin = async (scope: LogoutScope) => {
    if (busy.current) return;
    const userId = sessionStore ? sessionUserId(sessionStore.getState()) : null;
    if (userId === null) {
      await run(scope);
      return;
    }
    busy.current = true;
    setPending(scope);
    setFailure(null);
    let status: LocalDataStatus | null;
    try {
      status = await localData.inspect(userId);
    } catch {
      status = null;
    } finally {
      busy.current = false;
      setPending(null);
    }
    if (!status?.exists) {
      // Nothing to decide (or it cannot be read, in which case nothing is removed).
      await run(scope);
      return;
    }
    setKeep(status.cloudUnreachable);
    setUnderstood(false);
    setConfirming(false);
    setChoice({ scope, status });
  };

  const disabled = pending !== null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={buttonClass}
        disabled={disabled}
        onClick={() => void begin('local')}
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
            disabled={disabled || allGate.blocked}
            {...allGate.describedBy}
            onClick={() => void begin('global')}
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
          disabled={disabled || allGate.blocked}
          {...allGate.describedBy}
          onClick={() => {
            setConfirming(true);
          }}
        >
          Sign out of all devices
        </button>
      )}
      {allGate.blocked ? (
        <span
          id={allGate.noteId ?? undefined}
          role="note"
          className={`w-full text-sm ${tone === 'on-dark' ? 'text-fg-inverse-muted' : 'text-fg-muted'}`}
        >
          {allGate.reason}
        </span>
      ) : null}
      {choice ? (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className="bg-surface text-fg w-full max-w-prose space-y-3 rounded-md border border-border p-4"
        >
          <h2 id={titleId} className="text-lg font-semibold">
            Sign out and local data
          </h2>
          <LocalDataWarnings status={choice.status} />
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={keep}
              onChange={(event) => {
                setKeep(event.target.checked);
              }}
            />
            <span>
              Keep data on this device (sealed). Sealed means this app opens it again only when you
              sign in as the same user. It is not encryption.
            </span>
          </label>
          {keep ? null : (
            <p className="text-sm">
              Your data on this device will be removed. Your cloud data is not changed.
            </p>
          )}
          {!keep && choice.status.cloudUnreachable ? (
            <UnreachableConfirmation checked={understood} onChange={setUnderstood} />
          ) : null}
          <div className="flex flex-wrap items-start gap-2">
            {hasPendingOperations(choice.status) || choice.status.cloudUnreachable ? (
              <BackupExportAction capability={localData.backupExport} buttonClass={BASE_PLAIN} />
            ) : null}
            <button
              type="button"
              className={BASE_PLAIN}
              disabled={disabled || (!keep && choice.status.cloudUnreachable && !understood)}
              onClick={() => {
                void run(choice.scope, { keep, confirmUnreachable: understood });
              }}
            >
              {hasPendingOperations(choice.status)
                ? 'Log out anyway'
                : keep
                  ? 'Sign out and keep data'
                  : 'Sign out and remove data'}
            </button>
            <button
              type="button"
              className={BASE_PLAIN}
              disabled={disabled}
              onClick={() => {
                setChoice(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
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
