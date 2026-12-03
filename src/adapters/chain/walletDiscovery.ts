/**
 * Wallet discovery (design 10.3 `walletDiscovery`, R-9.1 AC1 and AC2). EIP-6963 announcements
 * are collected for a short window after the user opens the picker; if no wallet announced,
 * `window.ethereum` (EIP-1193) is offered as a single fallback entry.
 *
 * Nothing here runs on load. `discoverWallets` is called only from the picker's user action, so
 * importing or creating the wallet store registers no listener and dispatches no event.
 * Discovery asks a provider for nothing: no account, no chain id.
 */
import { isProvider, type Eip1193Provider } from './eip1193';

export const DISCOVERY_WINDOW_MS = 300;
export const MAX_WALLETS = 20;
const MAX_NAME_LENGTH = 64;
/** Wallet icons are `data:` images by the EIP-6963 rules. Anything else is dropped (CSP img-src). */
const ICON = /^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml)[;,]/i;
const MAX_ICON_LENGTH = 200_000;

export interface DiscoveredWallet {
  /** EIP-6963 uuid, or `window.ethereum`. */
  readonly id: string;
  readonly name: string;
  /** A `data:image/...` URI, or null. */
  readonly icon: string | null;
  readonly rdns: string | null;
  readonly source: 'eip6963' | 'window.ethereum';
  readonly provider: Eip1193Provider;
}

/** What the picker and the store keep: no provider object. */
export type WalletInfo = Pick<DiscoveredWallet, 'id' | 'name' | 'icon' | 'rdns' | 'source'>;

export function walletInfo(wallet: DiscoveredWallet): WalletInfo {
  return {
    id: wallet.id,
    name: wallet.name,
    icon: wallet.icon,
    rdns: wallet.rdns,
    source: wallet.source,
  };
}

/** The slice of `window` that discovery uses. */
export interface DiscoveryEnv {
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
  dispatchEvent: (event: Event) => boolean;
  readonly ethereum?: unknown;
}

export interface DiscoveryOptions {
  readonly windowMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
}

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Strip control characters and bidi controls, then cap the length.
  const text = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
  return text === '' ? null : text.slice(0, MAX_NAME_LENGTH);
}

function parseAnnouncement(event: Event): DiscoveredWallet | null {
  const detail = (event as { detail?: unknown }).detail;
  if (typeof detail !== 'object' || detail === null) return null;
  const { info, provider } = detail as { info?: unknown; provider?: unknown };
  if (typeof info !== 'object' || info === null || !isProvider(provider)) return null;
  const { uuid, name, icon, rdns } = info as Record<string, unknown>;
  const cleaned = cleanName(name);
  if (typeof uuid !== 'string' || uuid === '' || uuid.length > 100 || cleaned === null) return null;
  return {
    id: uuid,
    name: cleaned,
    icon:
      typeof icon === 'string' && icon.length <= MAX_ICON_LENGTH && ICON.test(icon) ? icon : null,
    rdns: typeof rdns === 'string' && rdns.length <= 100 ? rdns : null,
    source: 'eip6963',
    provider,
  };
}

/**
 * Collects wallets. Call only from a user action (opening the picker). Resolves after the
 * window with the announced wallets, or with the `window.ethereum` fallback when none announced.
 */
export function discoverWallets(
  env: DiscoveryEnv,
  options: DiscoveryOptions = {},
): Promise<readonly DiscoveredWallet[]> {
  const windowMs = options.windowMs ?? DISCOVERY_WINDOW_MS;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredWallet>();
    const onAnnounce = (event: Event): void => {
      const wallet = parseAnnouncement(event);
      if (wallet && !found.has(wallet.id) && found.size < MAX_WALLETS) found.set(wallet.id, wallet);
    };
    env.addEventListener('eip6963:announceProvider', onAnnounce);
    setTimer(() => {
      env.removeEventListener('eip6963:announceProvider', onAnnounce);
      if (found.size === 0 && isProvider(env.ethereum)) {
        resolve([
          {
            id: 'window.ethereum',
            name: 'Browser wallet',
            icon: null,
            rdns: null,
            source: 'window.ethereum',
            provider: env.ethereum,
          },
        ]);
        return;
      }
      resolve([...found.values()]);
    }, windowMs);
    env.dispatchEvent(new Event('eip6963:requestProvider'));
  });
}
