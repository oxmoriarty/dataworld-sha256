/**
 * The BroadcastChannel between the tabs of one user (R-17.7 AC2). The channel name carries the
 * user id (a UUID), so a tab of another user never sees the messages. Messages hold a fixed type
 * and fixed fields only: no payload, no record, no token, no error text. A receiver checks the
 * exact shape and ignores everything else. A message is never forwarded, so there is no loop.
 * Without `BroadcastChannel` every tab works alone.
 *
 * - `write`: a tab changed local data (the others refresh; the leader schedules a push).
 * - `synced`: the leader finished a run, with the state the other tabs show.
 * - `session`: a tab started or stopped acting for this user (sign-in again, logout), so a leader
 *   paused for sign-in can try again and the others refresh.
 * - `sync_request`, `sync_ack`, `sync_result`: a follower's "Sync now" asked of the leader, the
 *   leader's receipt and its answer.
 */
import type { SyncHold, SyncStatus } from '../../state/sync';

/** The part of `BroadcastChannel` used here, so tests can pass a fake. */
export interface TabChannelLike {
  postMessage: (message: unknown) => void;
  close: () => void;
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
}

export type TabMessage =
  | { readonly type: 'write' }
  | { readonly type: 'synced'; readonly status: SyncStatus; readonly hold: SyncHold }
  | { readonly type: 'session' }
  | { readonly type: 'sync_request'; readonly id: string; readonly manual: boolean }
  | { readonly type: 'sync_ack'; readonly id: string }
  | { readonly type: 'sync_result'; readonly id: string; readonly ok: boolean };

export interface TabChannel {
  post: (message: TabMessage) => void;
  /** Removes the listener and closes the channel. Later calls do nothing. */
  close: () => void;
}

const VERSION = 1;
const STATUSES: readonly string[] = ['idle', 'syncing', 'offline', 'cloud_unavailable'];
const HOLDS: readonly (string | null)[] = ['retrying', 'auth_required', null];
const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;

export function tabChannelName(userId: string): string {
  return `dw-sync:${userId}`;
}

function browserChannel(name: string): TabChannelLike | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
}

/** The message in `data`, or null when it is not exactly one of the known shapes. */
export function parseTabMessage(data: unknown): TabMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  if (m.v !== VERSION) return null;
  const keys = Object.keys(m).filter((k) => k !== 'v' && k !== 'type');
  const only = (...allowed: string[]): boolean =>
    keys.length === allowed.length && allowed.every((k) => keys.includes(k));
  switch (m.type) {
    case 'write':
      return only() ? { type: 'write' } : null;
    case 'session':
      return only() ? { type: 'session' } : null;
    case 'synced':
      return only('status', 'hold') &&
        typeof m.status === 'string' &&
        STATUSES.includes(m.status) &&
        HOLDS.includes(m.hold as string | null)
        ? { type: 'synced', status: m.status as SyncStatus, hold: m.hold as SyncHold }
        : null;
    case 'sync_request':
      return only('id', 'manual') &&
        typeof m.id === 'string' &&
        REQUEST_ID.test(m.id) &&
        typeof m.manual === 'boolean'
        ? { type: 'sync_request', id: m.id, manual: m.manual }
        : null;
    case 'sync_ack':
      return only('id') && typeof m.id === 'string' && REQUEST_ID.test(m.id)
        ? { type: 'sync_ack', id: m.id }
        : null;
    case 'sync_result':
      return only('id', 'ok') &&
        typeof m.id === 'string' &&
        REQUEST_ID.test(m.id) &&
        typeof m.ok === 'boolean'
        ? { type: 'sync_result', id: m.id, ok: m.ok }
        : null;
    default:
      return null;
  }
}

export function openTabChannel(options: {
  readonly userId: string;
  readonly onMessage: (message: TabMessage) => void;
  /** Defaults to the browser's `BroadcastChannel`. */
  readonly openChannel?: (name: string) => TabChannelLike | null;
}): TabChannel {
  const channel = (options.openChannel ?? browserChannel)(tabChannelName(options.userId));
  if (!channel) return { post: () => undefined, close: () => undefined };
  let closed = false;
  const listener = (event: { data: unknown }): void => {
    if (closed) return;
    const message = parseTabMessage(event.data);
    if (message) options.onMessage(message);
  };
  channel.addEventListener('message', listener);
  return {
    post(message) {
      if (closed) return;
      try {
        channel.postMessage({ v: VERSION, ...message });
      } catch {
        // A closed or failing channel must never break a save or a sync.
      }
    },
    close() {
      if (closed) return;
      closed = true;
      channel.removeEventListener('message', listener);
      channel.close();
    },
  };
}
