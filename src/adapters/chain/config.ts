/**
 * Chain configuration (P11.5, R-8.8, R-9.3 AC3, design 12.5). Both variables are public
 * (`VITE_` values are shipped to every browser): a contract address and an RPC URL. Neither
 * may hold a secret, so a URL with embedded credentials is rejected.
 *
 * - `VITE_REGISTRY_ADDRESS`: the deployed `ProvenanceRegistry`. There is no default. When it is
 *   unset or malformed, anchoring and verification are unavailable and `anchoringAvailability`
 *   says why.
 * - `VITE_BASE_RPC_URL`: optional. Defaults to the public Base Sepolia endpoint, because the
 *   public RPC carries no secret and needs no deployment decision. It is read with viem's HTTP
 *   transport only.
 *
 * Pure: no viem client, no network, no DOM.
 */
import { isAddress } from 'viem';
import { err, ok, type Result } from '../../core/result';
import type { Address } from '../../core/model';
import { chainError, type ChainError } from './errors';

export const REGISTRY_ADDRESS_VAR = 'VITE_REGISTRY_ADDRESS';
export const BASE_RPC_URL_VAR = 'VITE_BASE_RPC_URL';

export const BASE_SEPOLIA_CHAIN_ID = 84532;
/** Hex form used by `wallet_switchEthereumChain` (EIP-3326). */
export const BASE_SEPOLIA_CHAIN_ID_HEX = '0x14a34';
export const BASE_SEPOLIA_NAME = 'Base Sepolia';
export const DEFAULT_BASE_RPC_URL = 'https://sepolia.base.org';
export const BASE_SEPOLIA_EXPLORER_URL = 'https://sepolia.basescan.org';

export interface ChainConfig {
  readonly chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  /** Lower-case 0x + 40 hex, never the zero address. */
  readonly contract: Address;
  readonly rpcUrl: string;
}

/** The raw, unvalidated variables. */
export interface ChainEnv {
  readonly [REGISTRY_ADDRESS_VAR]?: unknown;
  readonly [BASE_RPC_URL_VAR]?: unknown;
}

const ZERO_ADDRESS = /^0x0{40}$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Lower-case address, or null when the text is not an address (bad length, bad checksum). */
export function normalizeAddress(raw: unknown): Address | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  // `strict` accepts all-lower or all-upper hex, and mixed case only with a valid checksum.
  if (!isAddress(text, { strict: true })) return null;
  const lower = text.toLowerCase();
  return ZERO_ADDRESS.test(lower) ? null : (lower as Address);
}

function rpcUrlOrNull(raw: unknown): string | null {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return DEFAULT_BASE_RPC_URL;
  }
  if (typeof raw !== 'string') return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.username !== '' || u.password !== '' || u.hash !== '') return null;
  if (u.protocol === 'https:') return u.href;
  // Plain http only for a local node in development.
  if (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname)) return u.href;
  return null;
}

/** Validates the two public variables. Never throws. */
export function parseChainConfig(env: ChainEnv): Result<ChainConfig, ChainError> {
  const rawAddress = env[REGISTRY_ADDRESS_VAR];
  if (
    rawAddress === undefined ||
    rawAddress === null ||
    (typeof rawAddress === 'string' && rawAddress.trim() === '')
  ) {
    return err(chainError('address_unset'));
  }
  const contract = normalizeAddress(rawAddress);
  if (contract === null) return err(chainError('address_invalid'));
  const rpcUrl = rpcUrlOrNull(env[BASE_RPC_URL_VAR]);
  if (rpcUrl === null) return err(chainError('rpc_url_invalid'));
  return ok({ chainId: BASE_SEPOLIA_CHAIN_ID, contract, rpcUrl });
}

export type AnchoringAvailability =
  | { readonly available: true; readonly config: ChainConfig }
  | {
      readonly available: false;
      readonly reason: 'address_unset' | 'address_invalid' | 'rpc_url_invalid';
      /** Text for the UI. Names the variable to set, never a value. */
      readonly message: string;
    };

/** Whether anchoring (and on-chain verification) can run with this configuration. */
export function anchoringAvailability(env: ChainEnv): AnchoringAvailability {
  const parsed = parseChainConfig(env);
  if (parsed.ok) return { available: true, config: parsed.value };
  const code = parsed.error.code;
  return {
    available: false,
    reason: code === 'address_invalid' || code === 'rpc_url_invalid' ? code : 'address_unset',
    message: parsed.error.message,
  };
}
