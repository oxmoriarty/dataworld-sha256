import { CloudOff } from 'lucide-react';
import type { CloudUnavailableReason } from '../auth/createAppCloud';
import { secondaryButtonClass } from '../public/FormField';

export const CLOUD_NOT_CONFIGURED_TEXT =
  'Cloud storage is not configured for this build, so signing in and saving worlds are unavailable. Nothing is saved on this device instead.';
export const CLOUD_LOAD_FAILED_TEXT =
  'Cloud storage could not be loaded, so signing in and saving worlds are unavailable. Nothing is saved on this device instead. Check your connection and reload the page.';

/**
 * Shown at the top of the page when the app started without a cloud backend. Cloud mode has no
 * device fallback for worlds, so the app fails closed: signing in is off and this says why.
 */
export function CloudUnavailableNotice({ reason }: { reason: CloudUnavailableReason }) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2 text-sm font-medium"
    >
      <CloudOff aria-hidden="true" size={16} className="shrink-0" />
      <p>{reason === 'load_failed' ? CLOUD_LOAD_FAILED_TEXT : CLOUD_NOT_CONFIGURED_TEXT}</p>
      {reason === 'load_failed' ? (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload
        </button>
      ) : null}
    </div>
  );
}
