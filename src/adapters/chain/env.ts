/**
 * The only place the chain variables are read from the build environment. Vite replaces each
 * `import.meta.env.VITE_*` access at build time, so the names are spelled out here.
 */
import { anchoringAvailability, type AnchoringAvailability, type ChainEnv } from './config';

export function readChainEnv(): ChainEnv {
  return {
    VITE_REGISTRY_ADDRESS: import.meta.env.VITE_REGISTRY_ADDRESS,
    VITE_BASE_RPC_URL: import.meta.env.VITE_BASE_RPC_URL,
  };
}

/** Availability for the running build. */
export function currentAnchoringAvailability(): AnchoringAvailability {
  return anchoringAvailability(readChainEnv());
}
