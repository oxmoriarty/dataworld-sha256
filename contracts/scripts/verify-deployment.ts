/**
 * Read-only verification of a ProvenanceRegistry deployment. Prints a JSON report.
 *
 *   npm run verify-deployment -- --address 0x... --tx 0x... --rpc-url https://sepolia.base.org
 *
 * Options:
 *   --address            Contract address reported by the deployer.
 *   --tx                 Deployment transaction hash.
 *   --rpc-url            JSON-RPC endpoint (default https://sepolia.base.org).
 *   --expected-chain-id  Default 84532 (Base Sepolia). Override only for local tests.
 *
 * Exit code 0 when every check passes, 1 when a check fails, 2 on bad arguments or a missing
 * artifact. It needs no key and sends no transaction. The RPC URL may contain a provider key, so
 * the report prints only its host name. Run `npm run build` first so the artifact exists.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createPublicClient, http } from 'viem';
import {
  BASE_SEPOLIA_CHAIN_ID,
  verifyDeployment,
  type ChainReader,
  type CompilerInfo,
  type RegistryArtifact,
} from './lib/verifyDeployment.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.resolve(here, '../artifacts');
const DEFAULT_RPC_URL = 'https://sepolia.base.org';

export function loadArtifact(dir = artifactsDir): {
  artifact: RegistryArtifact;
  compiler: CompilerInfo | null;
} {
  const file = path.join(dir, 'contracts/ProvenanceRegistry.sol/ProvenanceRegistry.json');
  const artifact = JSON.parse(fs.readFileSync(file, 'utf8')) as RegistryArtifact & {
    buildInfoId?: string;
  };
  let compiler: CompilerInfo | null = null;
  if (artifact.buildInfoId) {
    const infoFile = path.join(dir, 'build-info', `${artifact.buildInfoId}.json`);
    if (fs.existsSync(infoFile)) {
      const info = JSON.parse(fs.readFileSync(infoFile, 'utf8')) as {
        solcLongVersion?: string;
        solcVersion?: string;
        input?: {
          settings?: { evmVersion?: string; optimizer?: { enabled: boolean; runs: number } };
        };
      };
      const settings = info.input?.settings;
      compiler = {
        version: info.solcLongVersion ?? info.solcVersion ?? 'unknown',
        ...(settings?.evmVersion ? { evmVersion: settings.evmVersion } : {}),
        ...(settings?.optimizer ? { optimizer: settings.optimizer } : {}),
      };
    }
  }
  return { artifact, compiler };
}

async function main(): Promise<void> {
  let values: { address?: string; tx?: string; 'rpc-url'?: string; 'expected-chain-id'?: string };
  try {
    ({ values } = parseArgs({
      options: {
        address: { type: 'string' },
        tx: { type: 'string' },
        'rpc-url': { type: 'string' },
        'expected-chain-id': { type: 'string' },
      },
      strict: true,
    }));
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'invalid arguments');
    process.exit(2);
  }
  if (!values.address || !values.tx) {
    console.error(
      'Usage: verify-deployment --address 0x... --tx 0x... [--rpc-url URL] [--expected-chain-id N]',
    );
    process.exit(2);
  }
  const rpcUrl = values['rpc-url'] ?? DEFAULT_RPC_URL;
  let host: string;
  try {
    const url = new URL(rpcUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
    host = url.host;
  } catch {
    console.error('--rpc-url must be an http(s) URL');
    process.exit(2);
  }
  const expectedChainId = values['expected-chain-id']
    ? Number(values['expected-chain-id'])
    : BASE_SEPOLIA_CHAIN_ID;
  if (!Number.isSafeInteger(expectedChainId) || expectedChainId <= 0) {
    console.error('--expected-chain-id must be a positive integer');
    process.exit(2);
  }
  let loaded: ReturnType<typeof loadArtifact>;
  try {
    loaded = loadArtifact();
  } catch {
    console.error('Compiled artifact not found. Run `npm run build` in contracts/ first.');
    process.exit(2);
  }
  const client = createPublicClient({ transport: http(rpcUrl) }) as unknown as ChainReader;
  const report = await verifyDeployment({
    client,
    address: values.address,
    transactionHash: values.tx,
    expectedChainId,
    artifact: loaded.artifact,
    compiler: loaded.compiler,
  });
  console.log(JSON.stringify({ rpcHost: host, ...report }, null, 2));
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
