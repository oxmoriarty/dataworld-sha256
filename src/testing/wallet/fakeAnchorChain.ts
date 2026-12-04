/**
 * A scriptable `AnchorChain` for tests: every call is logged, every answer is set in `script`.
 * Test code only: nothing in the production entry may import `src/testing`.
 */
import {
  anchorFailure,
  type AnchorChain,
  type AnchorFailureCode,
  type ChainResult,
  type ReceiptRead,
} from '../../adapters/chain/anchorPort';
import { err, ok } from '../../core/result';

export const CONTRACT = `0x${'c0'.repeat(20)}` as const;
export const ACCOUNT = `0xabcdef0123456789abcdef0123456789abcdef01` as const;
export const TX_HASH = `0x${'7e'.repeat(32)}` as const;

export const failWith = <T>(code: AnchorFailureCode): ChainResult<T> => err(anchorFailure(code));

export interface FakeChain extends AnchorChain {
  readonly log: string[];
  script: {
    rpcChainId: ChainResult<number>;
    hasCode: ChainResult<boolean>;
    walletChainId: ChainResult<number | null>;
    simulate: ChainResult<void>;
    send: () => Promise<ChainResult<`0x${string}`>>;
    receipt: ChainResult<ReceiptRead | null>;
    known: ChainResult<boolean>;
    found: ChainResult<{ txHash: `0x${string}`; blockNumber: bigint; timestamp: bigint } | null>;
  };
}

export function fakeChain(): FakeChain {
  const log: string[] = [];
  const script: FakeChain['script'] = {
    rpcChainId: ok(84532),
    hasCode: ok(true),
    walletChainId: ok(84532),
    simulate: ok(undefined),
    send: () => Promise.resolve(ok(TX_HASH)),
    receipt: ok({ status: 'success', blockNumber: 77n, from: ACCOUNT, to: CONTRACT }),
    known: ok(true),
    found: ok(null),
  };
  const step =
    <R>(name: string, get: () => R) =>
    (): Promise<R> => {
      log.push(name);
      return Promise.resolve(get());
    };
  return {
    contract: CONTRACT,
    log,
    script,
    rpcChainId: step('rpcChainId', () => script.rpcChainId),
    hasContractCode: step('hasContractCode', () => script.hasCode),
    walletChainId: step('walletChainId', () => script.walletChainId),
    simulate: step('simulate', () => script.simulate),
    send: () => {
      log.push('send');
      return script.send();
    },
    getReceipt: step('getReceipt', () => script.receipt),
    waitForReceipt: step('waitForReceipt', () => script.receipt),
    isTransactionKnown: step('isTransactionKnown', () => script.known),
    findAnchor: step('findAnchor', () => script.found),
  };
}
