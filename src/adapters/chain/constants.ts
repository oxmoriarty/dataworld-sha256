/**
 * Network constants with no dependency on viem. The wallet store is part of the entry bundle
 * (state/ is loaded with the app shell), so it imports these instead of `config.ts`, which pulls
 * viem. Chain code that needs viem is loaded lazily by the routes that use it.
 */
export const BASE_SEPOLIA_CHAIN_ID = 84532;
/** Hex form used by `wallet_switchEthereumChain` (EIP-3326). */
export const BASE_SEPOLIA_CHAIN_ID_HEX = '0x14a34';
export const BASE_SEPOLIA_NAME = 'Base Sepolia';
export const DEFAULT_BASE_RPC_URL = 'https://sepolia.base.org';
export const BASE_SEPOLIA_EXPLORER_URL = 'https://sepolia.basescan.org';
