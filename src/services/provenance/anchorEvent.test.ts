import { custom } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { createAnchorChain, encodeAnchorCalldata } from '../../adapters/chain/anchorChain';
import {
  anchorFailure,
  type AnchorChain,
  type AnchorFailureCode,
  type ChainResult,
  type ReceiptRead,
} from '../../adapters/chain/anchorPort';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { deriveStatus } from '../../core/events';
import type { AnchorTx, ProvenanceEvent, World } from '../../core/model/types';
import { err, ok } from '../../core/result';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { makeWorld } from '../../testing/repository-contract';
import { MockProvider, RpcFailure } from '../../testing/wallet/mockProvider';
import { createWalletStore } from '../../state/wallet';
import type { RepositorySet } from '../repositories';
import { createProvenanceRecord } from './createRecord';
import {
  DROPPED_AFTER_SECONDS,
  prepareAnchor,
  recoverAnchor,
  resumePendingReceipts,
  saveUnsavedTransaction,
  settleTransaction,
  submitPrepared,
  type AnchorDeps,
} from './anchorEvent';

const CONTRACT = `0x${'c0'.repeat(20)}` as const;
const ACCOUNT = `0xabcdef0123456789abcdef0123456789abcdef01` as const;
const OTHER = `0x${'d2'.repeat(20)}` as const;
const TX_HASH = `0x${'7e'.repeat(32)}` as const;
const NOW = 1_800_000_000;

const fail = <T>(code: AnchorFailureCode): ChainResult<T> => err(anchorFailure(code));

interface FakeChain extends AnchorChain {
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

function fakeChain(): FakeChain {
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

async function setup(options: { savedToAccount?: boolean; connect?: boolean } = {}) {
  const repos = createInMemoryRepositories();
  const created = await repos.worlds.createWorld(makeWorld());
  if (!created.ok) throw new Error('world');
  const world: World = created.value;
  let n = 0;
  const saved = await createProvenanceRecord(
    repos.provenance,
    world,
    { type: 'dataset_snapshot' },
    {
      keccak256: referenceKeccak256,
      randomBytes: (len) => new Uint8Array(len).fill(9),
      now: () => NOW - 100,
      newId: () => `00000000-0000-4000-8000-00000000000${String((n += 1))}`,
    },
  );
  if (!saved.ok) throw new Error('event');
  const event: ProvenanceEvent = saved.value;
  const provider = new MockProvider({ accounts: [ACCOUNT] });
  const wallet = createWalletStore({
    discoveryEnv: {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => true,
    },
  });
  if (options.connect !== false) {
    const connected = await wallet.connect({
      id: 'w',
      name: 'Mock',
      icon: null,
      rdns: null,
      source: 'eip6963',
      provider,
    });
    if (!connected.ok) throw new Error('connect');
  }
  const chain = fakeChain();
  let ids = 0;
  const deps: AnchorDeps = {
    chain,
    repository: repos.provenance,
    wallet,
    isOnline: () => true,
    isSavedToAccount: () => Promise.resolve(options.savedToAccount ?? true),
    now: () => NOW,
    newId: () => `10000000-0000-4000-8000-00000000000${String((ids += 1))}`,
    receiptWaitMs: 50,
  };
  const reload = async (): Promise<ProvenanceEvent> => {
    const r = await repos.provenance.getEvent(event.id);
    if (!r.ok) throw new Error('reload');
    return r.value;
  };
  return { repos, world, event, provider, wallet, chain, deps, reload };
}

const codeOf = (r: { ok: boolean; error?: { code: string } }): string | undefined =>
  r.ok ? undefined : r.error?.code;

describe('prepareAnchor (design 10.4 steps 5 to 7)', () => {
  it('passes every check and sends nothing', async () => {
    const t = await setup();
    const prepared = await prepareAnchor(t.deps, t.event.id);
    expect(prepared).toEqual({
      ok: true,
      value: {
        eventId: t.event.id,
        eventHash: t.event.eventHash,
        account: ACCOUNT,
        contract: CONTRACT,
        chainId: 84532,
      },
    });
    expect(t.chain.log).toEqual(['rpcChainId', 'hasContractCode', 'walletChainId', 'simulate']);
    expect(t.provider.methods).not.toContain('eth_sendTransaction');
  });

  it('never reaches the wallet before the event is saved to the account', async () => {
    const t = await setup({ savedToAccount: false });
    const prepared = await prepareAnchor(t.deps, t.event.id);
    expect(codeOf(prepared)).toBe('not_saved');
    expect(t.chain.log).toEqual([]);
  });

  it('refuses an event that is not in the repository', async () => {
    const t = await setup();
    expect(codeOf(await prepareAnchor(t.deps, 'missing'))).toBe('not_saved');
  });

  it('refuses offline without any request', async () => {
    const t = await setup();
    const prepared = await prepareAnchor({ ...t.deps, isOnline: () => false }, t.event.id);
    expect(codeOf(prepared)).toBe('offline');
    expect(t.chain.log).toEqual([]);
  });

  it.each([
    ['rpc on another chain', (c: FakeChain) => (c.script.rpcChainId = ok(1)), 'wrong_rpc_chain'],
    ['no contract bytecode', (c: FakeChain) => (c.script.hasCode = ok(false)), 'no_code'],
    [
      'wallet on another chain',
      (c: FakeChain) => (c.script.walletChainId = ok(1)),
      'wrong_network',
    ],
    [
      'simulation revert',
      (c: FakeChain) => (c.script.simulate = fail('simulation_reverted')),
      'simulation_reverted',
    ],
    [
      'AlreadyAnchored from the simulation',
      (c: FakeChain) => (c.script.simulate = fail('already_anchored')),
      'already_anchored',
    ],
    ['rpc timeout', (c: FakeChain) => (c.script.rpcChainId = fail('rpc_timeout')), 'rpc_timeout'],
  ])('stops on %s before the wallet is asked', async (_name, arrange, code) => {
    const t = await setup();
    arrange(t.chain);
    expect(codeOf(await prepareAnchor(t.deps, t.event.id))).toBe(code);
    expect(t.chain.log).not.toContain('send');
  });

  it('needs a connected wallet', async () => {
    const t = await setup({ connect: false });
    expect(codeOf(await prepareAnchor(t.deps, t.event.id))).toBe('not_connected');
  });

  it('refuses a wallet on the wrong network', async () => {
    const t = await setup();
    t.provider.emit('chainChanged', '0x1');
    expect(codeOf(await prepareAnchor(t.deps, t.event.id))).toBe('wrong_network');
  });

  it('refuses an event that already has a confirmed or pending transaction', async () => {
    const t = await setup();
    const fact: AnchorTx = {
      id: '20000000-0000-4000-8000-000000000001',
      txHash: TX_HASH,
      chainId: 84532,
      contract: CONTRACT,
      submitter: ACCOUNT,
      submittedAt: NOW - 5,
      receipt: 'pending',
    };
    await t.repos.provenance.addTransaction(t.event.id, fact);
    expect(codeOf(await prepareAnchor(t.deps, t.event.id))).toBe('already_submitted');
    await t.repos.provenance.updateTransactionReceipt(fact.id, {
      receipt: 'success',
      blockNumber: '5',
    });
    expect(codeOf(await prepareAnchor(t.deps, t.event.id))).toBe('already_anchored');
  });

  it('allows a new attempt after a reverted transaction', async () => {
    const t = await setup();
    const fact: AnchorTx = {
      id: '20000000-0000-4000-8000-000000000001',
      txHash: TX_HASH,
      chainId: 84532,
      contract: CONTRACT,
      submitter: ACCOUNT,
      submittedAt: NOW - 5,
      receipt: 'pending',
    };
    await t.repos.provenance.addTransaction(t.event.id, fact);
    await t.repos.provenance.updateTransactionReceipt(fact.id, {
      receipt: 'reverted',
      blockNumber: '5',
    });
    expect((await prepareAnchor(t.deps, t.event.id)).ok).toBe(true);
  });
});

describe('submitPrepared', () => {
  async function prepared(t: Awaited<ReturnType<typeof setup>>) {
    const p = await prepareAnchor(t.deps, t.event.id);
    if (!p.ok) throw new Error('prepare');
    return p.value;
  }

  it('saves the pending fact, reads the receipt and derives confirmed', async () => {
    const t = await setup();
    const p = await prepared(t);
    const stages: string[] = [];
    const out = await submitPrepared(t.deps, p, (s) => stages.push(s));
    expect(out.kind).toBe('sent');
    expect(stages).toEqual(['awaiting_wallet', 'saving', 'waiting_receipt']);
    const stored = await t.reload();
    expect(stored.transactions).toHaveLength(1);
    expect(stored.transactions[0]).toMatchObject({
      txHash: TX_HASH,
      contract: CONTRACT,
      submitter: ACCOUNT,
      chainId: 84532,
      receipt: 'success',
      blockNumber: '77',
    });
    expect(deriveStatus(stored).status).toBe('confirmed');
  });

  it('writes the fact as pending before the receipt is read', async () => {
    const t = await setup();
    const p = await prepared(t);
    let seen: string | null = null;
    t.chain.waitForReceipt = async () => {
      seen = (await t.reload()).transactions[0]?.receipt ?? null;
      return ok(null);
    };
    const out = await submitPrepared(t.deps, p);
    expect(seen).toBe('pending');
    expect(out).toMatchObject({ kind: 'sent', settle: { kind: 'pending' } });
    expect(deriveStatus(await t.reload()).status).toBe('submitted');
  });

  it('treats a rejection (4001) as transient: nothing is persisted and the event stays local', async () => {
    const t = await setup();
    const p = await prepared(t);
    t.chain.script.send = () => Promise.resolve(fail('user_rejected'));
    expect(await submitPrepared(t.deps, p)).toEqual({ kind: 'rejected' });
    const stored = await t.reload();
    expect(stored.transactions).toEqual([]);
    expect(deriveStatus(stored).status).toBe('local');
  });

  it('reports insufficient funds without persisting anything', async () => {
    const t = await setup();
    const p = await prepared(t);
    t.chain.script.send = () => Promise.resolve(fail('insufficient_funds'));
    const out = await submitPrepared(t.deps, p);
    expect(out).toMatchObject({ kind: 'failed', failure: { code: 'insufficient_funds' } });
    expect((await t.reload()).transactions).toEqual([]);
  });

  it('records a reverted transaction as failed, never as success', async () => {
    const t = await setup();
    const p = await prepared(t);
    t.chain.script.receipt = ok({
      status: 'reverted',
      blockNumber: 9n,
      from: ACCOUNT,
      to: CONTRACT,
    });
    const out = await submitPrepared(t.deps, p);
    expect(out).toMatchObject({ kind: 'sent', settle: { kind: 'reverted' } });
    const stored = await t.reload();
    expect(stored.transactions[0]).toMatchObject({ receipt: 'reverted', blockNumber: '9' });
    expect(deriveStatus(stored).status).toBe('failed');
  });

  it('keeps the transaction pending when the receipt wait times out', async () => {
    const t = await setup();
    const p = await prepared(t);
    t.chain.script.receipt = ok(null);
    const out = await submitPrepared(t.deps, p);
    expect(out).toMatchObject({ kind: 'sent', settle: { kind: 'pending' } });
    expect(deriveStatus(await t.reload()).status).toBe('submitted');
  });

  it('keeps the transaction pending when the RPC fails while waiting', async () => {
    const t = await setup();
    const p = await prepared(t);
    t.chain.script.receipt = fail('rpc_timeout');
    const out = await submitPrepared(t.deps, p);
    expect(out).toMatchObject({
      kind: 'sent',
      settle: { kind: 'check_failed', failure: { code: 'rpc_timeout' } },
    });
    expect(deriveStatus(await t.reload()).status).toBe('submitted');
  });

  it('does not record success for a receipt of another address or contract', async () => {
    const t = await setup();
    const p = await prepared(t);
    t.chain.script.receipt = ok({ status: 'success', blockNumber: 3n, from: OTHER, to: CONTRACT });
    const out = await submitPrepared(t.deps, p);
    expect(out).toMatchObject({
      kind: 'sent',
      settle: { kind: 'check_failed', failure: { code: 'receipt_mismatch' } },
    });
    expect(deriveStatus(await t.reload()).status).toBe('submitted');
  });

  describe('wallet disconnect', () => {
    it('before the click is confirmed: nothing is sent', async () => {
      const t = await setup();
      const p = await prepared(t);
      await t.wallet.disconnect();
      const out = await submitPrepared(t.deps, p);
      expect(out).toMatchObject({ kind: 'failed', failure: { code: 'not_connected' } });
      expect(t.chain.log).not.toContain('send');
      expect((await t.reload()).transactions).toEqual([]);
    });

    it('while the wallet prompt is open: the failed request aborts cleanly', async () => {
      const t = await setup();
      const p = await prepared(t);
      t.chain.script.send = async () => {
        await t.wallet.disconnect();
        return fail('wallet_error');
      };
      const out = await submitPrepared(t.deps, p);
      expect(out).toMatchObject({ kind: 'failed', failure: { code: 'wallet_error' } });
      expect(deriveStatus(await t.reload()).status).toBe('local');
    });

    it('after the hash came back: the fact is still saved and its receipt still read', async () => {
      const t = await setup();
      const p = await prepared(t);
      t.chain.script.send = async () => {
        await t.wallet.disconnect();
        return ok(TX_HASH);
      };
      const out = await submitPrepared(t.deps, p);
      expect(out).toMatchObject({
        kind: 'sent',
        accountChanged: true,
        settle: { kind: 'confirmed' },
      });
      expect(deriveStatus(await t.reload()).status).toBe('confirmed');
    });
  });

  describe('account change', () => {
    it('before sending: refuses and sends nothing', async () => {
      const t = await setup();
      const p = await prepared(t);
      t.provider.emit('accountsChanged', [OTHER]);
      const out = await submitPrepared(t.deps, p);
      expect(out).toMatchObject({ kind: 'failed', failure: { code: 'account_changed' } });
      expect(t.chain.log).not.toContain('send');
    });

    it('while the wallet prompt is open: the saved fact is flagged', async () => {
      const t = await setup();
      const p = await prepared(t);
      t.chain.script.send = () => {
        t.provider.emit('accountsChanged', [OTHER]);
        return Promise.resolve(ok(TX_HASH));
      };
      const out = await submitPrepared(t.deps, p);
      expect(out).toMatchObject({ kind: 'sent', accountChanged: true });
      // The recorded submitter is the account the transaction was requested from.
      expect((await t.reload()).transactions[0]?.submitter).toBe(ACCOUNT);
    });
  });

  describe('persistence failure after broadcast', () => {
    function failingRepository(t: Awaited<ReturnType<typeof setup>>, failures: number) {
      let left = failures;
      const repository: RepositorySet['provenance'] = {
        ...t.repos.provenance,
        addTransaction: (eventId, tx) => {
          if (left > 0) {
            left -= 1;
            return Promise.resolve(err({ kind: 'unavailable' as const, message: 'down' }));
          }
          return t.repos.provenance.addTransaction(eventId, tx);
        },
      };
      return { ...t.deps, repository };
    }

    it('tries twice, then hands back the wallet hash and the fact to keep', async () => {
      const t = await setup();
      const p = await prepared(t);
      const add = vi.fn(() =>
        Promise.resolve(err({ kind: 'unavailable' as const, message: 'down' })),
      );
      const out = await submitPrepared(
        { ...t.deps, repository: { ...t.repos.provenance, addTransaction: add } },
        p,
      );
      expect(add).toHaveBeenCalledTimes(2);
      expect(out).toMatchObject({
        kind: 'unsaved',
        failure: { code: 'persist_failed' },
        transaction: { txHash: TX_HASH, receipt: 'pending' },
      });
      // No receipt wait happens on an unsaved fact: there is nothing to update.
      expect(t.chain.log).not.toContain('waitForReceipt');
    });

    it('saves on the second attempt without a notice', async () => {
      const t = await setup();
      const p = await prepared(t);
      const out = await submitPrepared(failingRepository(t, 1), p);
      expect(out.kind).toBe('sent');
      expect((await t.reload()).transactions).toHaveLength(1);
    });

    it('can be saved again later', async () => {
      const t = await setup();
      const p = await prepared(t);
      const out = await submitPrepared(failingRepository(t, 2), p);
      if (out.kind !== 'unsaved') throw new Error('expected unsaved');
      const again = await saveUnsavedTransaction(t.deps, t.event.id, out.transaction);
      expect(again).toMatchObject({ ok: true, value: { kind: 'confirmed' } });
      expect(deriveStatus(await t.reload()).status).toBe('confirmed');
    });
  });

  it('calls the wallet exactly once for one submit', async () => {
    const t = await setup();
    const p = await prepared(t);
    await submitPrepared(t.deps, p);
    expect(t.chain.log.filter((l) => l === 'send')).toHaveLength(1);
  });
});

describe('with the viem chain and a mock wallet provider', () => {
  it('one submit makes exactly one eth_sendTransaction whose calldata is selector plus one word', async () => {
    const t = await setup();
    const provider = new MockProvider({
      accounts: [ACCOUNT],
      handlers: { eth_sendTransaction: () => TX_HASH },
    });
    const wallet = createWalletStore({
      discoveryEnv: {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => true,
      },
    });
    await wallet.connect({
      id: 'w2',
      name: 'Mock',
      icon: null,
      rdns: null,
      source: 'eip6963',
      provider,
    });
    // Connecting alone sent nothing.
    expect(provider.methods).toEqual(['eth_requestAccounts', 'eth_chainId']);
    const rpc = custom(
      {
        request: ({ method }: { method: string }) => {
          switch (method) {
            case 'eth_chainId':
              return Promise.resolve('0x14a34');
            case 'eth_getCode':
              return Promise.resolve('0x6080');
            case 'eth_call':
              return Promise.resolve('0x');
            default:
              return Promise.reject(new Error(`unexpected ${method}`));
          }
        },
      },
      { retryCount: 0 },
    );
    const chain = createAnchorChain({
      config: { contract: CONTRACT, rpcUrl: 'https://rpc.invalid' },
      getProvider: () => wallet.getProvider(),
      transport: rpc,
    });
    const deps: AnchorDeps = { ...t.deps, chain, wallet };
    const p = await prepareAnchor(deps, t.event.id);
    if (!p.ok) throw new Error(`prepare ${p.error.code}`);
    // Preparing (simulation included) did not touch the wallet's signing methods.
    expect(provider.methods.filter((m) => m !== 'eth_chainId')).toEqual(['eth_requestAccounts']);
    // The receipt read is outside this test: the chain fake answers nothing, so the wait ends.
    const out = await submitPrepared({ ...deps, receiptWaitMs: 0 }, p.value);
    expect(['sent', 'unsaved']).toContain(out.kind);
    const sends = provider.requests.filter((r) => r.method === 'eth_sendTransaction');
    expect(sends).toHaveLength(1);
    const params = (sends[0]?.params as { data: string }[])[0];
    expect(params?.data).toBe(encodeAnchorCalldata(t.event.eventHash));
    expect(params?.data).toHaveLength(2 + 8 + 64);
    expect(provider.methods).not.toContain('personal_sign');
  });

  it('a wallet rejection maps to a transient outcome', async () => {
    const t = await setup();
    const provider = new MockProvider({
      accounts: [ACCOUNT],
      handlers: {
        eth_sendTransaction: () => {
          throw new RpcFailure(4001, 'User rejected the request.');
        },
      },
    });
    const wallet = createWalletStore({
      discoveryEnv: {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => true,
      },
    });
    await wallet.connect({
      id: 'w3',
      name: 'Mock',
      icon: null,
      rdns: null,
      source: 'eip6963',
      provider,
    });
    const rpc = custom(
      {
        request: ({ method }: { method: string }) =>
          Promise.resolve(
            method === 'eth_chainId' ? '0x14a34' : method === 'eth_getCode' ? '0x60' : '0x',
          ),
      },
      { retryCount: 0 },
    );
    const chain = createAnchorChain({
      config: { contract: CONTRACT, rpcUrl: 'https://rpc.invalid' },
      getProvider: () => wallet.getProvider(),
      transport: rpc,
    });
    const deps: AnchorDeps = { ...t.deps, chain, wallet };
    const p = await prepareAnchor(deps, t.event.id);
    if (!p.ok) throw new Error('prepare');
    expect(await submitPrepared(deps, p.value)).toEqual({ kind: 'rejected' });
    expect((await t.reload()).transactions).toEqual([]);
  });
});

describe('settleTransaction and reload resume', () => {
  const pendingFact = (submittedAt: number): AnchorTx => ({
    id: '30000000-0000-4000-8000-000000000001',
    txHash: TX_HASH,
    chainId: 84532,
    contract: CONTRACT,
    submitter: ACCOUNT,
    submittedAt,
    receipt: 'pending',
  });

  it('resumes after a reload: the stored pending fact is read and settled without a wallet', async () => {
    const t = await setup({ connect: false });
    await t.repos.provenance.addTransaction(t.event.id, pendingFact(NOW - 20));
    const events = await t.repos.provenance.listEvents();
    if (!events.ok) throw new Error('list');
    const results = await resumePendingReceipts(t.deps, events.value.events);
    expect(results.map((r) => r.kind)).toEqual(['confirmed']);
    expect(deriveStatus(await t.reload()).status).toBe('confirmed');
    expect(t.chain.log).toContain('waitForReceipt');
  });

  it('reads an older pending transaction once instead of waiting', async () => {
    const t = await setup({ connect: false });
    await t.repos.provenance.addTransaction(t.event.id, pendingFact(NOW - 3600));
    const events = await t.repos.provenance.listEvents();
    if (!events.ok) throw new Error('list');
    await resumePendingReceipts(t.deps, events.value.events);
    expect(t.chain.log).toContain('getReceipt');
    expect(t.chain.log).not.toContain('waitForReceipt');
  });

  it('does nothing offline', async () => {
    const t = await setup();
    await t.repos.provenance.addTransaction(t.event.id, pendingFact(NOW - 20));
    const events = await t.repos.provenance.listEvents();
    if (!events.ok) throw new Error('list');
    expect(
      await resumePendingReceipts({ ...t.deps, isOnline: () => false }, events.value.events),
    ).toEqual([]);
    expect(t.chain.log).toEqual([]);
  });

  it('records dropped only after the threshold and only when the node no longer knows the hash', async () => {
    const t = await setup();
    t.chain.script.receipt = ok(null);
    const old = pendingFact(NOW - DROPPED_AFTER_SECONDS - 1);
    await t.repos.provenance.addTransaction(t.event.id, old);

    t.chain.script.known = ok(true);
    expect((await settleTransaction(t.deps, old, { wait: false })).kind).toBe('pending');

    t.chain.script.known = ok(false);
    expect((await settleTransaction(t.deps, old, { wait: false })).kind).toBe('dropped');
    const stored = await t.reload();
    expect(stored.transactions[0]?.receipt).toBe('dropped');
    expect(deriveStatus(stored).status).toBe('failed');
  });

  it('never marks a young transaction dropped', async () => {
    const t = await setup();
    t.chain.script.receipt = ok(null);
    t.chain.script.known = ok(false);
    const young = pendingFact(NOW - 60);
    await t.repos.provenance.addTransaction(t.event.id, young);
    expect((await settleTransaction(t.deps, young, { wait: false })).kind).toBe('pending');
    expect(t.chain.log).not.toContain('isTransactionKnown');
  });
});

describe('recoverAnchor (R-8.9 AC8)', () => {
  it('records the transaction found in the EventAnchored log', async () => {
    const t = await setup();
    t.chain.script.found = ok({ txHash: TX_HASH, blockNumber: 77n, timestamp: BigInt(NOW - 30) });
    const out = await recoverAnchor(t.deps, t.event.id);
    expect(out).toMatchObject({
      kind: 'recovered',
      transaction: { txHash: TX_HASH, receipt: 'success', blockNumber: '77', submitter: ACCOUNT },
    });
    expect(deriveStatus(await t.reload()).status).toBe('confirmed');
  });

  it('does not add a second fact for a hash that is already recorded', async () => {
    const t = await setup();
    t.chain.script.found = ok({ txHash: TX_HASH, blockNumber: 77n, timestamp: BigInt(NOW - 30) });
    await recoverAnchor(t.deps, t.event.id);
    expect((await recoverAnchor(t.deps, t.event.id)).kind).toBe('already_recorded');
    expect((await t.reload()).transactions).toHaveLength(1);
  });

  it('reports when nothing was anchored by this address', async () => {
    const t = await setup();
    expect(await recoverAnchor(t.deps, t.event.id)).toEqual({ kind: 'none' });
    expect((await t.reload()).transactions).toEqual([]);
  });

  it('needs a connected wallet and a connection', async () => {
    const t = await setup({ connect: false });
    expect(await recoverAnchor(t.deps, t.event.id)).toMatchObject({
      kind: 'failed',
      failure: { code: 'not_connected' },
    });
    const u = await setup();
    expect(await recoverAnchor({ ...u.deps, isOnline: () => false }, u.event.id)).toMatchObject({
      kind: 'failed',
      failure: { code: 'offline' },
    });
  });
});
