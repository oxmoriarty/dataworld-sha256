import {
  custom,
  encodeErrorResult,
  keccak256,
  pad,
  toEventSelector,
  toFunctionSelector,
  toHex,
} from 'viem';
import { describe, expect, it } from 'vitest';
import { MockProvider, RpcFailure } from '../../testing/wallet/mockProvider';
import { createAnchorChain, encodeAnchorCalldata } from './anchorChain';
import { registryAbi } from './registryAbi';

const CONTRACT = `0x${'c0'.repeat(20)}` as const;
const ACCOUNT = `0x${'a1'.repeat(20)}` as const;
const HASH = `0x${'ab'.repeat(32)}` as const;
const TX = `0x${'7e'.repeat(32)}` as const;

type Handler = (params: unknown) => unknown;

/** A scripted JSON-RPC endpoint behind viem's `custom` transport: no network, no fetch. */
function fakeRpc(handlers: Record<string, Handler>) {
  const calls: { method: string; params: unknown }[] = [];
  const transport = custom(
    {
      request: ({ method, params }: { method: string; params?: unknown }) => {
        calls.push({ method, params });
        const handler = handlers[method];
        if (!handler) return Promise.reject(new Error(`unexpected ${method}`));
        try {
          return Promise.resolve(handler(params));
        } catch (error) {
          return Promise.reject(error instanceof Error ? error : new Error('failed'));
        }
      },
    },
    { retryCount: 0 },
  );
  return { transport, calls };
}

function rawReceipt(over: Record<string, unknown> = {}) {
  return {
    transactionHash: TX,
    transactionIndex: '0x0',
    blockHash: `0x${'bb'.repeat(32)}`,
    blockNumber: '0x10',
    from: ACCOUNT,
    to: CONTRACT,
    cumulativeGasUsed: '0x5208',
    gasUsed: '0x5208',
    effectiveGasPrice: '0x1',
    contractAddress: null,
    logs: [],
    logsBloom: `0x${'00'.repeat(256)}`,
    status: '0x1',
    type: '0x2',
    ...over,
  };
}

function chainWith(
  handlers: Record<string, Handler>,
  options: { provider?: MockProvider | null; now?: () => number } = {},
) {
  const rpc = fakeRpc(handlers);
  const provider = options.provider === undefined ? new MockProvider() : options.provider;
  const chain = createAnchorChain({
    config: { contract: CONTRACT, rpcUrl: 'https://rpc.invalid' },
    getProvider: () => provider,
    transport: rpc.transport,
    pollIntervalMs: 1,
    sleep: () => Promise.resolve(),
    ...(options.now ? { nowMs: options.now } : {}),
  });
  return { chain, rpc, provider };
}

describe('encodeAnchorCalldata (R-8.6 AC1)', () => {
  it('is the 4-byte selector of anchor(bytes32) plus exactly one 32-byte argument', () => {
    const data = encodeAnchorCalldata(HASH);
    expect(data).toHaveLength(2 + 8 + 64);
    expect(data.slice(0, 10)).toBe(toFunctionSelector('anchor(bytes32)'));
    expect(data.slice(10)).toBe(HASH.slice(2));
    expect(data.slice(0, 10)).toBe(keccak256(toHex('anchor(bytes32)')).slice(0, 10));
  });
});

describe('send', () => {
  it('makes exactly one eth_sendTransaction with the calldata and no signing request', async () => {
    const provider = new MockProvider({ handlers: { eth_sendTransaction: () => TX } });
    const { chain } = chainWith({}, { provider });
    const sent = await chain.send({ account: ACCOUNT, eventHash: HASH });
    expect(sent).toEqual({ ok: true, value: TX });
    const sends = provider.requests.filter((r) => r.method === 'eth_sendTransaction');
    expect(sends).toHaveLength(1);
    const tx = (sends[0]?.params as Record<string, string>[])[0];
    expect(tx?.data).toBe(encodeAnchorCalldata(HASH));
    expect(tx?.to?.toLowerCase()).toBe(CONTRACT);
    expect(tx?.from?.toLowerCase()).toBe(ACCOUNT);
    expect(tx?.value ?? '0x0').toMatch(/^0x0*$/);
    for (const m of provider.methods) {
      expect(['eth_chainId', 'eth_sendTransaction']).toContain(m);
    }
  });

  it.each([
    ['rejection 4001', new RpcFailure(4001, 'User rejected the request.'), 'user_rejected'],
    [
      'insufficient funds',
      new RpcFailure(-32000, 'insufficient funds for gas * price + value'),
      'insufficient_funds',
    ],
    ['nonce too low', new RpcFailure(-32000, 'nonce too low'), 'nonce_error'],
    ['open request', new RpcFailure(-32002, 'Request already pending'), 'request_pending'],
    [
      'anything else',
      new RpcFailure(-32603, 'internal https://secret.example/key'),
      'wallet_error',
    ],
  ])('maps %s without leaking provider text', async (_name, failure, code) => {
    const provider = new MockProvider({
      handlers: {
        eth_sendTransaction: () => {
          throw failure;
        },
      },
    });
    const { chain } = chainWith({}, { provider });
    const sent = await chain.send({ account: ACCOUNT, eventHash: HASH });
    expect(sent.ok).toBe(false);
    if (!sent.ok) {
      expect(sent.error.code).toBe(code);
      expect(sent.error.message).not.toContain('secret');
    }
  });

  it('rejects a malformed hash from the wallet', async () => {
    const provider = new MockProvider({ handlers: { eth_sendTransaction: () => '0x1234' } });
    const { chain } = chainWith({}, { provider });
    const sent = await chain.send({ account: ACCOUNT, eventHash: HASH });
    expect(sent.ok ? null : sent.error.code).toBe('bad_response');
  });

  it('fails without a wallet', async () => {
    const { chain } = chainWith({}, { provider: null });
    const sent = await chain.send({ account: ACCOUNT, eventHash: HASH });
    expect(sent.ok ? null : sent.error.code).toBe('not_connected');
  });
});

describe('simulate', () => {
  it('succeeds without touching the wallet', async () => {
    const provider = new MockProvider();
    const { chain, rpc } = chainWith({ eth_call: () => '0x' }, { provider });
    expect((await chain.simulate({ account: ACCOUNT, eventHash: HASH })).ok).toBe(true);
    expect(rpc.calls.map((c) => c.method)).toContain('eth_call');
    expect(provider.requests).toEqual([]);
  });

  const revertWith = (data: `0x${string}`) => () => {
    throw Object.assign(new Error('execution reverted'), { code: 3, data });
  };

  it('surfaces AlreadyAnchored', async () => {
    const data = encodeErrorResult({
      abi: registryAbi,
      errorName: 'AlreadyAnchored',
      args: [ACCOUNT, HASH],
    });
    const { chain } = chainWith({ eth_call: revertWith(data) });
    const result = await chain.simulate({ account: ACCOUNT, eventHash: HASH });
    expect(result.ok ? null : result.error.code).toBe('already_anchored');
  });

  it('maps another revert to simulation_reverted', async () => {
    const data = encodeErrorResult({ abi: registryAbi, errorName: 'ZeroHash' });
    const { chain } = chainWith({ eth_call: revertWith(data) });
    const result = await chain.simulate({ account: ACCOUNT, eventHash: HASH });
    expect(result.ok ? null : result.error.code).toBe('simulation_reverted');
  });

  it('maps an unreachable endpoint to rpc_error', async () => {
    const { chain } = chainWith({
      eth_call: () => {
        throw new Error('down');
      },
    });
    const result = await chain.simulate({ account: ACCOUNT, eventHash: HASH });
    expect(result.ok ? null : result.error.code).toBe('rpc_error');
  });
});

describe('receipts', () => {
  it('reads the receipt of exactly the asked hash', async () => {
    const { chain } = chainWith({ eth_getTransactionReceipt: () => rawReceipt() });
    const read = await chain.getReceipt(TX);
    expect(read).toEqual({
      ok: true,
      value: { status: 'success', blockNumber: 16n, from: ACCOUNT, to: CONTRACT },
    });
  });

  it('reads a reverted receipt', async () => {
    const { chain } = chainWith({
      eth_getTransactionReceipt: () => rawReceipt({ status: '0x0' }),
    });
    const read = await chain.getReceipt(TX);
    expect(read.ok && read.value?.status).toBe('reverted');
  });

  it('ignores a receipt for a different hash', async () => {
    const { chain } = chainWith({
      eth_getTransactionReceipt: () => rawReceipt({ transactionHash: `0x${'11'.repeat(32)}` }),
    });
    expect(await chain.getReceipt(TX)).toEqual({ ok: true, value: null });
  });

  it('returns null when the node has no receipt', async () => {
    const { chain } = chainWith({ eth_getTransactionReceipt: () => null });
    expect(await chain.getReceipt(TX)).toEqual({ ok: true, value: null });
  });

  it('polls until a receipt appears', async () => {
    let polls = 0;
    const { chain } = chainWith({
      eth_getTransactionReceipt: () => {
        polls += 1;
        return polls < 3 ? null : rawReceipt();
      },
    });
    const read = await chain.waitForReceipt(TX, { timeoutMs: 60_000 });
    expect(read.ok && read.value?.status).toBe('success');
    expect(polls).toBe(3);
  });

  it('gives up with null at the timeout', async () => {
    let clock = 0;
    const { chain } = chainWith(
      { eth_getTransactionReceipt: () => null },
      {
        now: () => {
          clock += 1_000;
          return clock;
        },
      },
    );
    expect(await chain.waitForReceipt(TX, { timeoutMs: 5_000 })).toEqual({ ok: true, value: null });
  });

  it('reports whether the node still knows a transaction', async () => {
    const { chain: missing } = chainWith({ eth_getTransactionByHash: () => null });
    expect(await missing.isTransactionKnown(TX)).toEqual({ ok: true, value: false });
  });
});

describe('chain reads', () => {
  it('reports the RPC chain id and whether bytecode exists', async () => {
    const { chain } = chainWith({
      eth_chainId: () => '0x14a34',
      eth_getCode: () => '0x6080',
    });
    expect(await chain.rpcChainId()).toEqual({ ok: true, value: 84532 });
    expect(await chain.hasContractCode()).toEqual({ ok: true, value: true });
    const { chain: empty } = chainWith({ eth_getCode: () => '0x' });
    expect(await empty.hasContractCode()).toEqual({ ok: true, value: false });
  });

  it('reads the wallet chain id from the provider', async () => {
    const provider = new MockProvider({ chainId: '0x1' });
    const { chain } = chainWith({}, { provider });
    expect(await chain.walletChainId()).toEqual({ ok: true, value: 1 });
  });
});

describe('findAnchor (log-scan recovery, R-8.9 AC8)', () => {
  const T0 = 1_700_000_000n;
  const blockAt = (n: bigint) => ({
    number: toHex(n),
    hash: `0x${'bb'.repeat(32)}`,
    parentHash: `0x${'00'.repeat(32)}`,
    timestamp: toHex(T0 + n * 2n),
    transactions: [],
    nonce: '0x0000000000000000',
    sha3Uncles: `0x${'00'.repeat(32)}`,
    logsBloom: `0x${'00'.repeat(256)}`,
    transactionsRoot: `0x${'00'.repeat(32)}`,
    stateRoot: `0x${'00'.repeat(32)}`,
    receiptsRoot: `0x${'00'.repeat(32)}`,
    miner: `0x${'00'.repeat(20)}`,
    difficulty: '0x0',
    totalDifficulty: '0x0',
    extraData: '0x',
    size: '0x1',
    gasLimit: '0x1',
    gasUsed: '0x0',
    uncles: [],
  });
  const word = (n: bigint) => toHex(n, { size: 32 });
  // getAnchor returns (bool exists, uint64 timestamp).
  const anchorResult = (exists: boolean, timestamp: bigint) =>
    `0x${word(exists ? 1n : 0n).slice(2)}${word(timestamp).slice(2)}`;

  it('finds the block by its timestamp and reads the one log in it', async () => {
    const ANCHOR_BLOCK = 4_321n;
    const { chain, rpc } = chainWith({
      eth_call: () => anchorResult(true, T0 + ANCHOR_BLOCK * 2n),
      eth_blockNumber: () => toHex(1_000_000n),
      eth_getBlockByNumber: (params) => blockAt(BigInt((params as string[])[0] ?? '0x0')),
      eth_getLogs: () => [
        {
          address: CONTRACT,
          blockHash: `0x${'bb'.repeat(32)}`,
          blockNumber: toHex(ANCHOR_BLOCK),
          data: word(T0 + ANCHOR_BLOCK * 2n),
          logIndex: '0x0',
          removed: false,
          topics: [toEventSelector('EventAnchored(address,bytes32,uint64)'), pad(ACCOUNT), HASH],
          transactionHash: TX,
          transactionIndex: '0x0',
        },
      ],
    });
    const found = await chain.findAnchor({ submitter: ACCOUNT, eventHash: HASH });
    expect(found).toEqual({
      ok: true,
      value: { txHash: TX, blockNumber: ANCHOR_BLOCK, timestamp: T0 + ANCHOR_BLOCK * 2n },
    });
    // Binary search: about log2(1e6) block reads, not a scan.
    expect(rpc.calls.filter((c) => c.method === 'eth_getBlockByNumber').length).toBeLessThan(25);
  });

  it('returns null when nothing is anchored for the address and hash', async () => {
    const { chain } = chainWith({ eth_call: () => anchorResult(false, 0n) });
    expect(await chain.findAnchor({ submitter: ACCOUNT, eventHash: HASH })).toEqual({
      ok: true,
      value: null,
    });
  });
});
