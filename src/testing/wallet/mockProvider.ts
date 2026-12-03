/**
 * Test double for an EIP-1193 provider and the `window` slice used by EIP-6963 discovery.
 * Test code only: nothing in the production entry may import `src/testing`.
 */
import type { Eip1193Provider } from '../../adapters/chain/eip1193';

export interface MockRequest {
  readonly method: string;
  readonly params?: unknown;
}

export type RequestHandler = (params: unknown) => unknown;

export class RpcFailure extends Error {
  constructor(
    readonly code: number,
    message = 'provider error',
  ) {
    super(message);
  }
}

export interface MockProviderOptions {
  accounts?: string[];
  chainId?: string;
  /** Overrides per method. A handler may throw `RpcFailure`. */
  handlers?: Record<string, RequestHandler>;
  /** Leave out `on` and `removeListener`. */
  noEvents?: boolean;
}

export class MockProvider implements Eip1193Provider {
  readonly requests: MockRequest[] = [];
  accounts: string[];
  chainId: string;
  readonly handlers: Record<string, RequestHandler>;
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  on?: Eip1193Provider['on'];
  removeListener?: Eip1193Provider['removeListener'];

  constructor(options: MockProviderOptions = {}) {
    this.accounts = options.accounts ?? ['0xAbCdEf0123456789aBcDeF0123456789AbCdEf01'];
    this.chainId = options.chainId ?? '0x14a34';
    this.handlers = options.handlers ?? {};
    if (!options.noEvents) {
      this.on = (event, listener) => {
        const set = this.listeners.get(event) ?? new Set();
        set.add(listener);
        this.listeners.set(event, set);
      };
      this.removeListener = (event, listener) => {
        this.listeners.get(event)?.delete(listener);
      };
    }
  }

  request = (args: { method: string; params?: readonly unknown[] | object }): Promise<unknown> => {
    this.requests.push({ method: args.method, params: args.params });
    const handler = this.handlers[args.method];
    try {
      if (handler) return Promise.resolve(handler(args.params));
      switch (args.method) {
        case 'eth_requestAccounts':
          return Promise.resolve([...this.accounts]);
        case 'eth_chainId':
          return Promise.resolve(this.chainId);
        case 'wallet_switchEthereumChain': {
          const target = (args.params as { chainId: string }[])[0]?.chainId;
          if (target) this.chainId = target;
          return Promise.resolve(null);
        }
        default:
          return Promise.reject(new RpcFailure(-32601, 'method not found'));
      }
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('failed'));
    }
  };

  get methods(): string[] {
    return this.requests.map((r) => r.method);
  }

  listenerCount(event?: string): number {
    if (event) return this.listeners.get(event)?.size ?? 0;
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const l of [...(this.listeners.get(event) ?? [])]) l(...args);
  }
}

type Listener = (event: Event) => void;

/** A `window` stand-in: records listeners and answers `eip6963:requestProvider`. */
export class MockWindow {
  readonly listeners = new Map<string, Set<Listener>>();
  readonly dispatched: string[] = [];
  readonly announcers: { info: Record<string, unknown>; provider: unknown }[] = [];
  ethereum?: unknown;
  addCalls = 0;

  addEventListener = (type: string, listener: Listener): void => {
    this.addCalls += 1;
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  };
  removeEventListener = (type: string, listener: Listener): void => {
    this.listeners.get(type)?.delete(listener);
  };
  dispatchEvent = (event: Event): boolean => {
    this.dispatched.push(event.type);
    if (event.type === 'eip6963:requestProvider') {
      for (const a of this.announcers) this.announce(a.info, a.provider);
    }
    return true;
  };

  announce(info: Record<string, unknown>, provider: unknown): void {
    const event = Object.assign(new Event('eip6963:announceProvider'), {
      detail: { info, provider },
    });
    for (const l of [...(this.listeners.get('eip6963:announceProvider') ?? [])]) l(event);
  }
}

export const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';
