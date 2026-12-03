/**
 * Wallet session (design 10.3 `walletSession`, R-9.1, R-9.2, R-9.5). A controller over a small
 * state sink. It holds the chosen provider in a closure (never in state), keeps everything in
 * memory, and persists nothing: no address is written to storage, a repository or a request.
 *
 * Independence (R-9.5 AC4): this module imports nothing from `services/auth` or the cloud
 * adapter, and the auth modules import nothing from here. The protected application resets the
 * wallet when the session ends (`state/protectedStores.ts` destroys the bundle).
 *
 * The only provider requests made here are `eth_requestAccounts`, `eth_chainId`,
 * `wallet_switchEthereumChain`, `wallet_addEthereumChain` and, on request,
 * `wallet_revokePermissions`. There is no signing and no transaction request.
 */
import { err, ok, type Result } from '../../core/result';
import type { Address } from '../../core/model';
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_CHAIN_ID_HEX,
  BASE_SEPOLIA_EXPLORER_URL,
  BASE_SEPOLIA_NAME,
  DEFAULT_BASE_RPC_URL,
} from './constants';
import {
  firstAccount,
  parseHexQuantity,
  providerErrorCodes,
  type Eip1193Provider,
} from './eip1193';
import {
  discoverWallets,
  walletInfo,
  type DiscoveredWallet,
  type DiscoveryEnv,
  type DiscoveryOptions,
  type WalletInfo,
} from './walletDiscovery';

export type WalletSessionState =
  | { readonly status: 'disconnected' }
  | { readonly status: 'connecting'; readonly wallet: WalletInfo }
  | {
      readonly status: 'connected';
      readonly wallet: WalletInfo;
      readonly address: Address;
      readonly chainId: typeof BASE_SEPOLIA_CHAIN_ID;
    }
  | {
      readonly status: 'wrong_network';
      readonly wallet: WalletInfo;
      readonly address: Address;
      /** The wallet's chain id, or null when the wallet reported something unreadable. */
      readonly chainId: number | null;
    };

export type WalletErrorCode =
  | 'not_connected'
  | 'busy'
  | 'cancelled'
  | 'rejected'
  | 'request_pending'
  | 'no_account'
  | 'bad_response'
  | 'switch_failed'
  | 'provider_error';

export interface WalletError {
  readonly kind: 'wallet';
  readonly code: WalletErrorCode;
  readonly message: string;
}

const MESSAGES: Readonly<Record<WalletErrorCode, string>> = {
  not_connected: 'No wallet is connected.',
  busy: 'A wallet connection is already in progress.',
  cancelled: 'The wallet connection was cancelled.',
  rejected: 'You declined the request in your wallet. Nothing was changed.',
  request_pending: 'Your wallet already has an open request. Open the wallet to continue.',
  no_account: 'The wallet did not share an account.',
  bad_response: 'The wallet returned an answer this app cannot read.',
  switch_failed: 'The wallet is not on Base Sepolia (chain id 84532).',
  provider_error: 'The wallet could not complete the request.',
};

const walletError = (code: WalletErrorCode): WalletError => ({
  kind: 'wallet',
  code,
  message: MESSAGES[code],
});

/** Why Base Sepolia is required, shown before a network switch (R-9.2 AC1). */
export const BASE_SEPOLIA_REQUIREMENT_TEXT =
  'Data World anchors fingerprints on Base Sepolia (chain id 84532), a test network. ' +
  'Your wallet must use that network to submit. Switching networks does not move any funds.';

const USER_REJECTED = 4001;
const UNRECOGNIZED_CHAIN = 4902;
const REQUEST_PENDING = -32002;
/** `4200` is "unsupported method" (EIP-1193), `-32601` is "method not found" (JSON-RPC). */
const UNSUPPORTED_METHOD = new Set([4200, -32601]);

function mapProviderError(error: unknown): WalletError {
  const codes = providerErrorCodes(error);
  if (codes.includes(USER_REJECTED)) return walletError('rejected');
  if (codes.includes(REQUEST_PENDING)) return walletError('request_pending');
  return walletError('provider_error');
}

/** Result of `disconnect`. `unsupported` means the wallet has no `wallet_revokePermissions`. */
export type RevokeOutcome = 'not_requested' | 'revoked' | 'unsupported' | 'failed';

export interface StateSink {
  getState: () => WalletSessionState;
  setState: (next: WalletSessionState) => void;
}

export interface WalletSessionDeps {
  readonly state: StateSink;
  /** The `window` slice for discovery. Defaults to the global `window` when it exists. */
  readonly discoveryEnv?: DiscoveryEnv | undefined;
  readonly discoveryOptions?: DiscoveryOptions;
}

export interface WalletSession {
  /** User action only: collects wallets for the picker. */
  discover: () => Promise<readonly DiscoveredWallet[]>;
  /** `eth_requestAccounts` then `eth_chainId`; nothing else is requested. */
  connect: (wallet: DiscoveredWallet) => Promise<Result<void, WalletError>>;
  /** `wallet_switchEthereumChain`, falling back to `wallet_addEthereumChain` on 4902. */
  ensureBaseSepolia: () => Promise<Result<void, WalletError>>;
  /** Forgets the wallet locally. With `revokePermissions`, then asks the wallet to revoke. */
  disconnect: (options?: { revokePermissions?: boolean }) => Promise<RevokeOutcome>;
  /** `disconnect()` then discovery, for the picker. */
  switchWallet: () => Promise<readonly DiscoveredWallet[]>;
  /** Synchronous local teardown for logout and user switch. Never calls the wallet. */
  reset: () => void;
  /** The connected provider for the anchor module (P11.7), or null. Not for UI code. */
  getProvider: () => Eip1193Provider | null;
}

function stateFor(
  wallet: WalletInfo,
  address: Address,
  chainId: number | null,
): WalletSessionState {
  return chainId === BASE_SEPOLIA_CHAIN_ID
    ? { status: 'connected', wallet, address, chainId }
    : { status: 'wrong_network', wallet, address, chainId };
}

export function createWalletSession(deps: WalletSessionDeps): WalletSession {
  const { state } = deps;
  let provider: Eip1193Provider | null = null;
  let info: WalletInfo | null = null;
  let generation = 0;
  let unsubscribe: (() => void) | null = null;
  /** Latest accountsChanged seen while connecting: an address, null for none, undefined for no event. */
  const connecting: { accounts?: Address | null } = {};
  const pendingAccounts = (): Address | null | undefined => connecting.accounts;

  const env = (): DiscoveryEnv | null =>
    deps.discoveryEnv ?? (typeof window === 'undefined' ? null : window);

  const current = (): { address: Address } | null => {
    const s = state.getState();
    return s.status === 'connected' || s.status === 'wrong_network' ? s : null;
  };

  /** Drops the provider, its listeners and the state. Invalidates every request in flight. */
  const teardown = (): void => {
    generation += 1;
    unsubscribe?.();
    unsubscribe = null;
    provider = null;
    info = null;
    state.setState({ status: 'disconnected' });
  };

  const applyChain = (address: Address, chainId: number | null): void => {
    if (info) state.setState(stateFor(info, address, chainId));
  };

  const subscribe = (target: Eip1193Provider, gen: number): void => {
    if (typeof target.on !== 'function' || typeof target.removeListener !== 'function') return;
    const live = (): boolean => gen === generation && provider === target;
    const onAccounts = (accounts: unknown): void => {
      if (!live()) return;
      const next = firstAccount(accounts);
      const s = state.getState();
      if (s.status === 'connecting') {
        connecting.accounts = next;
        return;
      }
      if (next === null) {
        teardown();
        return;
      }
      if (s.status === 'connected' || s.status === 'wrong_network') {
        applyChain(next, s.chainId);
      }
    };
    const onChain = (chain: unknown): void => {
      if (!live()) return;
      const s = current();
      if (s) applyChain(s.address, parseHexQuantity(chain));
    };
    const onDisconnect = (): void => {
      if (live()) teardown();
    };
    target.on('accountsChanged', onAccounts);
    target.on('chainChanged', onChain);
    target.on('disconnect', onDisconnect);
    unsubscribe = () => {
      target.removeListener?.('accountsChanged', onAccounts);
      target.removeListener?.('chainChanged', onChain);
      target.removeListener?.('disconnect', onDisconnect);
    };
  };

  const session: WalletSession = {
    discover() {
      const e = env();
      return e ? discoverWallets(e, deps.discoveryOptions) : Promise.resolve([]);
    },

    async connect(wallet) {
      if (state.getState().status === 'connecting') return err(walletError('busy'));
      teardown();
      delete connecting.accounts;
      const gen = generation;
      const target = wallet.provider;
      provider = target;
      info = walletInfo(wallet);
      state.setState({ status: 'connecting', wallet: info });
      try {
        const accounts = await target.request({ method: 'eth_requestAccounts' });
        if (gen !== generation) return err(walletError('cancelled'));
        const address = firstAccount(accounts);
        if (address === null) {
          teardown();
          return err(walletError(Array.isArray(accounts) ? 'no_account' : 'bad_response'));
        }
        // Listen before the next await so an accountsChanged during eth_chainId is not lost.
        subscribe(target, gen);
        const chain = parseHexQuantity(await target.request({ method: 'eth_chainId' }));
        if (gen !== generation) return err(walletError('cancelled'));
        const changed = pendingAccounts();
        if (changed === null) {
          teardown();
          return err(walletError('no_account'));
        }
        applyChain(changed ?? address, chain);
        return ok(undefined);
      } catch (error) {
        if (gen !== generation) return err(walletError('cancelled'));
        teardown();
        return err(mapProviderError(error));
      }
    },

    async ensureBaseSepolia() {
      const gen = generation;
      const target = provider;
      const s = current();
      if (!target || !s) return err(walletError('not_connected'));
      try {
        try {
          await target.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: BASE_SEPOLIA_CHAIN_ID_HEX }],
          });
        } catch (error) {
          if (!providerErrorCodes(error).includes(UNRECOGNIZED_CHAIN)) throw error;
          await target.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: BASE_SEPOLIA_CHAIN_ID_HEX,
                chainName: BASE_SEPOLIA_NAME,
                nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
                // The public endpoint, not the app's configured URL, which may carry a key.
                rpcUrls: [DEFAULT_BASE_RPC_URL],
                blockExplorerUrls: [BASE_SEPOLIA_EXPLORER_URL],
              },
            ],
          });
        }
        if (gen !== generation) return err(walletError('cancelled'));
        // Read the chain again: it is the wallet's answer, not an assumption that the switch worked.
        const chain = parseHexQuantity(await target.request({ method: 'eth_chainId' }));
        if (gen !== generation) return err(walletError('cancelled'));
        // The account may have changed during the awaits above; keep the latest one.
        const latest = current();
        if (!latest) return err(walletError('not_connected'));
        applyChain(latest.address, chain);
        return chain === BASE_SEPOLIA_CHAIN_ID ? ok(undefined) : err(walletError('switch_failed'));
      } catch (error) {
        if (gen !== generation) return err(walletError('cancelled'));
        return err(mapProviderError(error));
      }
    },

    async disconnect(options) {
      const target = provider;
      teardown();
      if (!options?.revokePermissions || !target) return 'not_requested';
      try {
        await target.request({
          method: 'wallet_revokePermissions',
          params: [{ eth_accounts: {} }],
        });
        return 'revoked';
      } catch (error) {
        return providerErrorCodes(error).some((c) => UNSUPPORTED_METHOD.has(c))
          ? 'unsupported'
          : 'failed';
      }
    },

    async switchWallet() {
      await session.disconnect();
      return session.discover();
    },

    reset() {
      teardown();
    },

    getProvider: () => provider,
  };
  return session;
}
