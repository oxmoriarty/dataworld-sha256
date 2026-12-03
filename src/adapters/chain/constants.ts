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
/** Blocks a receipt must be buried under before it counts as confirmed (R-9.4 AC4). */
export const CONFIRMATION_BLOCKS = 1;
/** Faucet guidance shown with an insufficient-funds message (R-9.3 AC2). */
export const FAUCET_GUIDE_URL = 'https://docs.base.org/get-started/get-funds';
