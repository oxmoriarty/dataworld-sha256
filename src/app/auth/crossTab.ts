/**
 * Tells the other tabs of this browser that the user signed out (R-13.6). The message carries a
 * fixed type and nothing else: no user id, email, token or password. A receiver validates the
 * exact shape, then calls `onSignedOut`, which must not announce again, so there is no loop.
 * Without `BroadcastChannel` the module does nothing.
 */
const CHANNEL_NAME = 'dw-auth';
const SIGNED_OUT_MESSAGE = { type: 'signed_out' } as const;

/** The part of `BroadcastChannel` used here, so tests can pass a stub. */
export interface ChannelLike {
  postMessage: (message: unknown) => void;
  close: () => void;
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
}

export interface CrossTabSync {
  /** Call after this tab signed out. */
  announceSignedOut: () => void;
  /** Removes the listener and closes the channel. Later calls do nothing. */
  dispose: () => void;
}

function browserChannel(name: string): ChannelLike | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
}

function isSignedOutMessage(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false;
  const keys = Object.keys(data);
  return keys.length === 1 && (data as { type?: unknown }).type === SIGNED_OUT_MESSAGE.type;
}

export function createCrossTabSync(options: {
  onSignedOut: () => void;
  openChannel?: (name: string) => ChannelLike | null;
}): CrossTabSync {
  const channel = (options.openChannel ?? browserChannel)(CHANNEL_NAME);
  if (!channel) return { announceSignedOut: () => undefined, dispose: () => undefined };

  let closed = false;
  const listener = (event: { data: unknown }): void => {
    if (!closed && isSignedOutMessage(event.data)) options.onSignedOut();
  };
  channel.addEventListener('message', listener);

  return {
    announceSignedOut() {
      if (closed) return;
      try {
        channel.postMessage({ ...SIGNED_OUT_MESSAGE });
      } catch {
        // A closed or failing channel must never break logout.
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      channel.removeEventListener('message', listener);
      channel.close();
    },
  };
}
