import { describe, expect, it, vi } from 'vitest';
import { AbiDecodingZeroDataError, TimeoutError } from 'viem';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../../testing/eventFixtures';
import { viemKeccak256 } from './keccak';
import type { ChainRpc } from './publicClient';
import { verifyEvent, type VerifyEventDeps } from './verifyEvent';
import type { VerifyEventInput } from '../../core/events';

const CONTRACT = '0x1234567890abcdef1234567890abcdef12345678';
const OTHER_CONTRACT = '0x9999999999999999999999999999999999999999';
const SUBMITTER = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';

const input: VerifyEventInput = {
  canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
  salt: FIXTURE_SALT,
  eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  eventType: 'entity_state_change',
  submitter: SUBMITTER,
  chainId: 84532,
  contract: CONTRACT,
};

function rpc(overrides: Partial<ChainRpc> = {}): ChainRpc {
  return {
    getChainId: () => Promise.resolve(84532),
    getCode: () => Promise.resolve('0x6080'),
    getBlockNumber: () => Promise.resolve(777n),
    readAnchor: () => Promise.resolve([true, 1_700_000_100n]),
    ...overrides,
  };
}

function deps(overrides: Partial<VerifyEventDeps> = {}): VerifyEventDeps {
  return {
    rpc: rpc(),
    keccak256: viemKeccak256,
    config: { chainId: 84532, contract: CONTRACT },
    ...overrides,
  };
}

const rejecting = (e: Error) => () => Promise.reject(e);

describe('verifyEvent', () => {
  it('match: hash intact and anchored; reports submitter, block time and block', async () => {
    const readAnchor = vi.fn(() => Promise.resolve([true, 1_700_000_100n]));
    const r = await verifyEvent(input, deps({ rpc: rpc({ readAnchor }) }));
    expect(r).toEqual({
      result: 'match',
      eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
      submitter: SUBMITTER,
      contract: CONTRACT,
      chainId: 84532,
      onchainTimestamp: '1700000100',
      blockNumber: '777',
      contractSource: 'config',
    });
    expect(readAnchor).toHaveBeenCalledWith({
      contract: CONTRACT,
      submitter: SUBMITTER,
      eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
      blockNumber: 777n,
    });
  });

  it('tampered payload gives mismatch and makes no RPC call', async () => {
    const getChainId = vi.fn(() => Promise.resolve(84532));
    const tampered = {
      ...input,
      canonicalJson: input.canonicalJson.replace('offline', 'operational'),
    };
    const r = await verifyEvent(tampered, deps({ rpc: rpc({ getChainId }) }));
    expect(r).toMatchObject({
      result: 'mismatch',
      reason: 'hash_changed',
      message: 'The record has changed since it was hashed.',
    });
    expect(getChainId).not.toHaveBeenCalled();
  });

  it('a changed expected hash gives mismatch', async () => {
    const r = await verifyEvent({ ...input, eventHash: `0x${'00'.repeat(32)}` }, deps());
    expect(r).toMatchObject({ result: 'mismatch', reason: 'hash_changed' });
  });

  it('a changed salt gives mismatch even though the payload hashes correctly', async () => {
    const r = await verifyEvent({ ...input, salt: `0x${'11'.repeat(32)}` }, deps());
    expect(r).toMatchObject({ result: 'mismatch', reason: 'salt_mismatch' });
  });

  it('a changed event type gives mismatch', async () => {
    const r = await verifyEvent({ ...input, eventType: 'dataset_snapshot' }, deps());
    expect(r).toMatchObject({ result: 'mismatch', reason: 'type_mismatch' });
  });

  it('not found: the contract has no anchor for this submitter and hash', async () => {
    const r = await verifyEvent(
      input,
      deps({ rpc: rpc({ readAnchor: () => Promise.resolve([false, 0n]) }) }),
    );
    expect(r).toMatchObject({ result: 'not_found', blockNumber: '777' });
  });

  it('wrong chain in the record is an error, with no RPC call', async () => {
    const getChainId = vi.fn(() => Promise.resolve(84532));
    const r = await verifyEvent({ ...input, chainId: 1 }, deps({ rpc: rpc({ getChainId }) }));
    expect(r).toMatchObject({ result: 'error', reason: 'chain_mismatch' });
    expect(getChainId).not.toHaveBeenCalled();
  });

  it('wrong contract in the record is an error', async () => {
    const r = await verifyEvent({ ...input, contract: OTHER_CONTRACT }, deps());
    expect(r).toMatchObject({ result: 'error', reason: 'contract_mismatch' });
  });

  it('an explicit override accepts a different contract and says so', async () => {
    const readAnchor = vi.fn(() => Promise.resolve([true, 5n]));
    const r = await verifyEvent(
      { ...input, contract: OTHER_CONTRACT },
      deps({ rpc: rpc({ readAnchor }), contractOverride: OTHER_CONTRACT }),
    );
    expect(r).toMatchObject({ result: 'match', contractSource: 'override' });
    expect(readAnchor).toHaveBeenCalledWith(expect.objectContaining({ contract: OTHER_CONTRACT }));
  });

  it('an override does not rescue a record that names a third contract', async () => {
    const r = await verifyEvent(input, deps({ contractOverride: OTHER_CONTRACT }));
    expect(r).toMatchObject({ result: 'error', reason: 'contract_mismatch' });
  });

  it('without configuration the result is not_configured (but hash checks still run)', async () => {
    expect(await verifyEvent(input, deps({ config: null }))).toMatchObject({
      result: 'error',
      reason: 'not_configured',
    });
    const tampered = { ...input, eventHash: `0x${'00'.repeat(32)}` };
    expect(await verifyEvent(tampered, deps({ config: null }))).toMatchObject({
      result: 'mismatch',
    });
  });

  it('the RPC reporting another network is an error', async () => {
    const r = await verifyEvent(
      input,
      deps({ rpc: rpc({ getChainId: () => Promise.resolve(1) }) }),
    );
    expect(r).toMatchObject({ result: 'error', reason: 'rpc_wrong_chain' });
  });

  it('no contract at the address is an error', async () => {
    const r = await verifyEvent(
      input,
      deps({ rpc: rpc({ getCode: () => Promise.resolve('0x') }) }),
    );
    expect(r).toMatchObject({ result: 'error', reason: 'no_code' });
  });

  it('RPC error and timeout are errors, never not_found', async () => {
    const down = await verifyEvent(
      input,
      deps({ rpc: rpc({ readAnchor: rejecting(new Error('503 secret-host')) }) }),
    );
    expect(down).toMatchObject({ result: 'error', reason: 'rpc_error' });
    expect(JSON.stringify(down)).not.toContain('secret-host');
    const slow = await verifyEvent(
      input,
      deps({
        rpc: rpc({
          getBlockNumber: rejecting(new TimeoutError({ body: {}, url: 'https://x.example' })),
        }),
      }),
    );
    expect(slow).toMatchObject({ result: 'error', reason: 'rpc_timeout' });
  });

  it('a non-contract answer is an ABI decode error', async () => {
    const r = await verifyEvent(
      input,
      deps({ rpc: rpc({ readAnchor: rejecting(new AbiDecodingZeroDataError()) }) }),
    );
    expect(r).toMatchObject({ result: 'error', reason: 'abi_decode' });
  });

  it('rejects malformed input before any hashing or RPC call', async () => {
    const keccak256 = vi.fn(viemKeccak256);
    for (const bad of [
      { ...input, salt: '0x12' },
      { ...input, eventHash: 'nope' },
      { ...input, submitter: '0xABCDEF' },
      { ...input, contract: SUBMITTER.toUpperCase() },
      { ...input, chainId: 1.5 },
    ]) {
      expect(await verifyEvent(bad, deps({ keccak256 }))).toMatchObject({
        result: 'error',
        reason: 'invalid_input',
      });
    }
    expect(keccak256).not.toHaveBeenCalled();
  });

  it('a hash that matches text which is not an event is an error, not a match', async () => {
    const text = '{"hello":"world"}';
    const hash = viemKeccak256(new TextEncoder().encode(text));
    const r = await verifyEvent({ ...input, canonicalJson: text, eventHash: hash }, deps());
    expect(r).toMatchObject({ result: 'error', reason: 'invalid_payload' });
  });

  it('a hash source that returns garbage is an error', async () => {
    const r = await verifyEvent(input, deps({ keccak256: () => 'oops' }));
    expect(r).toMatchObject({ result: 'error', reason: 'hash_failed' });
  });
});
