import type { Page } from '@playwright/test';

/**
 * Request recording for the e2e suite. No test may reach a real host: every request that is not
 * served by the test site is answered here or aborted, and the aborted ones are listed so a test
 * can assert that no unexpected host was contacted.
 */

export const RPC_URL = 'https://sepolia.base.org/';
/** Must equal E2E_REGISTRY_ADDRESS in vite.config.ts. */
export const REGISTRY = '0x00000000000000000000000000000000000e2e01';

const DATA_PATHS = ['/rest/', '/auth/', '/rpc/', '/storage/'];

export interface RpcCall {
  readonly method: string;
  readonly params: unknown[];
}

export interface Recorder {
  /** Every request that went to the test site, as path plus query. */
  readonly site: string[];
  /** Every JSON-RPC call that reached the intercepted public RPC URL. */
  readonly rpc: RpcCall[];
  /** Requests to any host other than the test site and the RPC URL. They were aborted. */
  readonly external: string[];
  /** Requests whose path looks like a Supabase data endpoint (served by the test site or not). */
  readonly dataEndpoints: string[];
}

export interface RecordOptions {
  /** Answers one JSON-RPC call. Defaults to answering `eth_chainId` and code only. */
  readonly answer?: (call: { id: unknown; method: string; params?: unknown[] }) => unknown;
  /** Extra hosts that are answered with an empty 204 instead of being aborted. */
  readonly tolerate?: readonly string[];
}

const defaultAnswer = (call: { id: unknown; method: string }): unknown =>
  call.method === 'eth_chainId'
    ? { jsonrpc: '2.0', id: call.id, result: '0x14a34' }
    : { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: 'method not found' } };

/** Starts recording on a page. Call before the first navigation. */
export async function recordRequests(
  page: Page,
  origin: string,
  options: RecordOptions = {},
): Promise<Recorder> {
  const recorder: Recorder = { site: [], rpc: [], external: [], dataEndpoints: [] };
  const answer = options.answer ?? defaultAnswer;
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      await route.continue();
      return;
    }
    const parsed = new URL(url);
    if (DATA_PATHS.some((p) => parsed.pathname.startsWith(p))) recorder.dataEndpoints.push(url);
    if (url.startsWith(origin)) {
      recorder.site.push(parsed.pathname + parsed.search);
      await route.continue();
      return;
    }
    if (url === RPC_URL) {
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
      };
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors });
        return;
      }
      const body = JSON.parse(route.request().postData() ?? 'null') as unknown;
      const calls = (Array.isArray(body) ? body : [body]) as {
        id: unknown;
        method: string;
        params?: unknown[];
      }[];
      for (const c of calls) recorder.rpc.push({ method: c.method, params: c.params ?? [] });
      const replies = calls.map(answer);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: cors,
        body: JSON.stringify(Array.isArray(body) ? replies : replies[0]),
      });
      return;
    }
    if (options.tolerate?.includes(parsed.host) === true) {
      await route.fulfill({ status: 204 });
      return;
    }
    recorder.external.push(url);
    await route.abort('blockedbyclient');
  });
  return recorder;
}

/** JSON-RPC methods that would change chain state. No test but the Submit test may see one. */
export const WRITE_METHODS = ['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_sign'];

const word = (value: bigint | number): string => BigInt(value).toString(16).padStart(64, '0');

export interface ChainScript {
  /** The registry reports this (submitter, event hash) pair as anchored at `blockTime`. */
  readonly holds?: {
    readonly submitter: string;
    readonly eventHash: string;
    readonly blockTime: number;
    readonly blockNumber: number;
  };
  /** A successful receipt for this transaction, as the node returns it after one block. */
  readonly receipt?: {
    readonly txHash: string;
    readonly from: string;
    readonly blockNumber: number;
  };
}

/** Answers JSON-RPC like a Base Sepolia node, with only the facts in `script`. */
export function chainAnswerer(script: ChainScript = {}): NonNullable<RecordOptions['answer']> {
  const { holds, receipt } = script;
  const blockNumber = holds?.blockNumber ?? receipt?.blockNumber ?? 1;
  return (call) => {
    const respond = (result: unknown) => ({ jsonrpc: '2.0', id: call.id, result });
    switch (call.method) {
      case 'eth_chainId':
        return respond('0x14a34');
      case 'eth_blockNumber':
        return respond(`0x${blockNumber.toString(16)}`);
      case 'eth_getCode':
        return respond('0x608060405234801561001057600080fd5b50');
      case 'eth_getTransactionReceipt':
        return respond(
          receipt === undefined
            ? null
            : {
                transactionHash: receipt.txHash,
                transactionIndex: '0x0',
                blockHash: `0x${'bb'.repeat(32)}`,
                blockNumber: `0x${receipt.blockNumber.toString(16)}`,
                from: receipt.from,
                to: REGISTRY,
                cumulativeGasUsed: '0x5208',
                gasUsed: '0x5208',
                effectiveGasPrice: '0x1',
                contractAddress: null,
                logs: [],
                logsBloom: `0x${'00'.repeat(256)}`,
                status: '0x1',
                type: '0x2',
              },
        );
      case 'eth_call': {
        const tx = (call.params?.[0] ?? {}) as { data?: string; input?: string; to?: string };
        const data = (tx.data ?? tx.input ?? '').toLowerCase();
        const known =
          holds !== undefined &&
          tx.to?.toLowerCase() === REGISTRY &&
          data.slice(10) ===
            `${'0'.repeat(24)}${holds.submitter.slice(2)}${holds.eventHash.slice(2)}`;
        if (holds === undefined) return respond('0x');
        return respond(`0x${word(known ? 1 : 0)}${word(known ? holds.blockTime : 0)}`);
      }
      default:
        return {
          jsonrpc: '2.0',
          id: call.id,
          error: { code: -32601, message: 'method not found' },
        };
    }
  };
}
