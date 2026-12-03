import { describe, expect, it, vi } from 'vitest';
import {
  AbiDecodingZeroDataError,
  ContractFunctionRevertedError,
  ContractFunctionExecutionError,
  HttpRequestError,
  TimeoutError,
} from 'viem';
import { registryAbi } from './registryAbi';
import { chainError, classifyRpcError } from './errors';
import { checkRpcChain, getAnchor, getCode, type ChainRpc } from './publicClient';

const CONTRACT = '0x1234567890abcdef1234567890abcdef12345678';
const SUBMITTER = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const HASH = `0x${'ab'.repeat(32)}` as const;

function rpc(overrides: Partial<ChainRpc> = {}): ChainRpc {
  return {
    getChainId: () => Promise.resolve(84532),
    getCode: () => Promise.resolve('0x6080'),
    getBlockNumber: () => Promise.resolve(123n),
    readAnchor: () => Promise.resolve([true, 1_700_000_000n]),
    ...overrides,
  };
}

const rejects = (e: unknown) => () => Promise.reject(e instanceof Error ? e : new Error(String(e)));

describe('classifyRpcError', () => {
  it('maps a viem timeout, also when wrapped', () => {
    const timeout = new TimeoutError({ body: {}, url: 'https://secret.example/key' });
    expect(classifyRpcError(timeout).code).toBe('rpc_timeout');
    const wrapped = new ContractFunctionExecutionError(timeout, {
      abi: registryAbi,
      functionName: 'getAnchor',
      args: [SUBMITTER, HASH],
    });
    expect(classifyRpcError(wrapped).code).toBe('rpc_timeout');
  });

  it('maps a contract revert', () => {
    const revert = new ContractFunctionRevertedError({
      abi: registryAbi,
      functionName: 'getAnchor',
    });
    const wrapped = new ContractFunctionExecutionError(revert, {
      abi: registryAbi,
      functionName: 'getAnchor',
      args: [SUBMITTER, HASH],
    });
    expect(classifyRpcError(wrapped).code).toBe('contract_revert');
  });

  it('maps ABI decoding failures', () => {
    expect(classifyRpcError(new AbiDecodingZeroDataError()).code).toBe('abi_decode');
  });

  it('maps HTTP and unknown failures to rpc_error without leaking the URL', () => {
    const http = new HttpRequestError({ url: 'https://rpc.example/secret-key', status: 500 });
    const mapped = classifyRpcError(http);
    expect(mapped.code).toBe('rpc_error');
    expect(JSON.stringify(mapped)).not.toContain('secret-key');
    expect(classifyRpcError('boom').code).toBe('rpc_error');
    expect(classifyRpcError(undefined).code).toBe('rpc_error');
  });
});

describe('checkRpcChain', () => {
  it('passes on 84532', async () => {
    expect((await checkRpcChain(rpc())).ok).toBe(true);
  });
  it('wrong chain', async () => {
    const r = await checkRpcChain(rpc({ getChainId: () => Promise.resolve(1) }));
    expect(r).toEqual({ ok: false, error: chainError('wrong_chain') });
  });
  it('RPC error and timeout', async () => {
    const e = await checkRpcChain(rpc({ getChainId: rejects(new Error('down')) }));
    expect(!e.ok && e.error.code).toBe('rpc_error');
    const t = await checkRpcChain(
      rpc({ getChainId: rejects(new TimeoutError({ body: {}, url: 'https://x.example' })) }),
    );
    expect(!t.ok && t.error.code).toBe('rpc_timeout');
  });
});

describe('getCode', () => {
  it('returns bytecode', async () => {
    expect(await getCode(rpc(), CONTRACT)).toEqual({ ok: true, value: '0x6080' });
  });
  it.each([undefined, '0x'])('no code (%j) gives no_code', async (code) => {
    const r = await getCode(rpc({ getCode: () => Promise.resolve(code) }), CONTRACT);
    expect(!r.ok && r.error.code).toBe('no_code');
  });
  it('RPC error', async () => {
    const r = await getCode(rpc({ getCode: rejects(new Error('down')) }), CONTRACT);
    expect(!r.ok && r.error.code).toBe('rpc_error');
  });
});

describe('getAnchor', () => {
  const args = { contract: CONTRACT, submitter: SUBMITTER, eventHash: HASH } as const;

  it('reads an existing anchor pinned to the block just read', async () => {
    const readAnchor = vi.fn(() => Promise.resolve([true, 1_700_000_000n]));
    const r = await getAnchor(rpc({ readAnchor }), args);
    expect(r).toEqual({
      ok: true,
      value: { exists: true, timestamp: 1_700_000_000n, blockNumber: 123n },
    });
    expect(readAnchor).toHaveBeenCalledWith({ ...args, blockNumber: 123n });
  });

  it('reads an absent anchor', async () => {
    const r = await getAnchor(rpc({ readAnchor: () => Promise.resolve([false, 0n]) }), args);
    expect(r.ok && r.value.exists).toBe(false);
  });

  it('contract revert', async () => {
    const revert = new ContractFunctionRevertedError({
      abi: registryAbi,
      functionName: 'getAnchor',
    });
    const r = await getAnchor(rpc({ readAnchor: rejects(revert) }), args);
    expect(!r.ok && r.error.code).toBe('contract_revert');
  });

  it('zero data from a non-contract address is an ABI decode error', async () => {
    const r = await getAnchor(rpc({ readAnchor: rejects(new AbiDecodingZeroDataError()) }), args);
    expect(!r.ok && r.error.code).toBe('abi_decode');
  });

  it.each([
    ['not an array', 'x'],
    ['wrong length', [true]],
    ['wrong types', ['yes', 5n]],
    ['number timestamp', [true, 5]],
    ['exists with zero timestamp', [true, 0n]],
    ['missing with timestamp', [false, 5n]],
  ])('malformed return (%s) is an ABI decode error', async (_n, value) => {
    const r = await getAnchor(rpc({ readAnchor: () => Promise.resolve(value) }), args);
    expect(!r.ok && r.error.code).toBe('abi_decode');
  });

  it('timeout and RPC failure, on either call', async () => {
    const timeout = new TimeoutError({ body: {}, url: 'https://x.example' });
    const a = await getAnchor(rpc({ getBlockNumber: rejects(timeout) }), args);
    expect(!a.ok && a.error.code).toBe('rpc_timeout');
    const b = await getAnchor(rpc({ readAnchor: rejects(new Error('down')) }), args);
    expect(!b.ok && b.error.code).toBe('rpc_error');
  });
});
