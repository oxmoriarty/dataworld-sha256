import type { Page } from '@playwright/test';

export const WALLET_ACCOUNT = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
export const WALLET_TX_HASH = `0x${'5e'.repeat(32)}`;

export interface WalletCall {
  readonly method: string;
  readonly params: unknown;
}

/**
 * A page with no wallet at all. `window.ethereum` is a getter that counts reads and answers
 * undefined, and every `eip6963:requestProvider` event is counted. Reads and requests are kept in
 * `window.__walletProbe`.
 */
export async function installNoWallet(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = { ethereumReads: 0, discoveryRequests: 0 };
    (window as unknown as Record<string, unknown>).__walletProbe = probe;
    Object.defineProperty(window, 'ethereum', {
      configurable: true,
      get: () => {
        probe.ethereumReads += 1;
        return undefined;
      },
    });
    window.addEventListener('eip6963:requestProvider', () => {
      probe.discoveryRequests += 1;
    });
  });
}

export function walletProbe(
  page: Page,
): Promise<{ ethereumReads: number; discoveryRequests: number }> {
  return page.evaluate(
    () =>
      (window as unknown as { __walletProbe: { ethereumReads: number; discoveryRequests: number } })
        .__walletProbe,
  );
}

/**
 * Installs an EIP-1193 mock that announces itself through EIP-6963 when the picker asks. It records
 * every request, and the event names that have a live listener, in `window.__walletCalls` and
 * `window.__walletListeners`.
 */
export async function installMockWallet(page: Page): Promise<void> {
  await page.addInitScript(
    ([account, txHash]) => {
      const w = window as unknown as Record<string, unknown>;
      const calls: { method: string; params: unknown }[] = [];
      const listeners = new Map<string, Set<unknown>>();
      w.__walletCalls = calls;
      w.__walletListeners = () =>
        [...listeners.entries()].filter(([, set]) => set.size > 0).map(([name]) => name);
      const provider = {
        request: ({ method, params }: { method: string; params?: unknown }) => {
          calls.push({ method, params });
          switch (method) {
            case 'eth_requestAccounts':
              return Promise.resolve([account]);
            case 'eth_chainId':
              return Promise.resolve('0x14a34');
            case 'eth_sendTransaction':
              return Promise.resolve(txHash);
            default:
              return Promise.reject(Object.assign(new Error('unsupported'), { code: -32601 }));
          }
        },
        on: (name: string, fn: unknown) => {
          const set = listeners.get(name) ?? new Set();
          set.add(fn);
          listeners.set(name, set);
        },
        removeListener: (name: string, fn: unknown) => {
          listeners.get(name)?.delete(fn);
        },
      };
      window.addEventListener('eip6963:requestProvider', () => {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: {
              info: {
                uuid: 'mock-wallet',
                name: 'Mock wallet',
                icon: 'data:image/svg+xml;base64,PHN2Zy8+',
                rdns: 'test.mock',
              },
              provider,
            },
          }),
        );
      });
    },
    [WALLET_ACCOUNT, WALLET_TX_HASH] as const,
  );
}

export const walletCalls = (page: Page): Promise<WalletCall[]> =>
  page.evaluate(() => (window as unknown as { __walletCalls: WalletCall[] }).__walletCalls);

export const walletListeners = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as { __walletListeners: () => string[] }).__walletListeners(),
  );
