/** Message protocol between the page and the service worker (design 5.7). */

/** Page to worker: this window does (or no longer does) have an authenticated session. */
export const SESSION_MESSAGE = 'dw/session';
/** Page to waiting worker: the user chose to update now. */
export const SKIP_WAITING_MESSAGE = 'dw/skip-waiting';
/** Worker to page: please announce the current session state again. */
export const REQUEST_SESSION_MESSAGE = 'dw/request-session';

/** Worker to page: the session flag was recorded (used by tests and for ordering). */
export const SESSION_ACK_MESSAGE = 'dw/session-ack';

export interface SessionMessage {
  readonly type: typeof SESSION_MESSAGE;
  readonly authenticated: boolean;
}

export function isSessionMessage(data: unknown): data is SessionMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: unknown }).type === SESSION_MESSAGE &&
    typeof (data as { authenticated?: unknown }).authenticated === 'boolean'
  );
}

export function isMessageOfType(data: unknown, type: string): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === type;
}
