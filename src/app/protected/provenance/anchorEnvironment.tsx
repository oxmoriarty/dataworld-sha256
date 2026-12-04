/**
 * What the anchoring UI needs from the build: whether the registry contract is configured and how
 * to create the chain object. The default reads the build variables and creates the viem chain.
 * Tests and the e2e build provide their own value; nothing else changes.
 */
import { createContext, useContext } from 'react';
import { createAnchorChain } from '../../../adapters/chain/anchorChain';
import type { AnchorChain } from '../../../adapters/chain/anchorPort';
import { currentAnchoringAvailability } from '../../../adapters/chain/env';
import type { Eip1193Provider } from '../../../adapters/chain/eip1193';
import { viemKeccak256 } from '../../../adapters/chain/keccak';
import { createViemRpc } from '../../../adapters/chain/publicClient';
import { verifyEvent } from '../../../adapters/chain/verifyEvent';
import type { VerifyEventInput, VerifyResult } from '../../../core/events';

export type AnchorEnvironment =
  | {
      readonly available: true;
      readonly createChain: (getProvider: () => Eip1193Provider | null) => AnchorChain;
      /** A read-only verifier on the public chain client. It needs no wallet. */
      readonly createVerifier: () => (input: VerifyEventInput) => Promise<VerifyResult>;
    }
  | { readonly available: false; readonly reason: string };

export function defaultAnchorEnvironment(): AnchorEnvironment {
  const availability = currentAnchoringAvailability();
  if (!availability.available) return { available: false, reason: availability.message };
  const { config } = availability;
  return {
    available: true,
    createChain: (getProvider) => createAnchorChain({ config, getProvider }),
    createVerifier: () => {
      const rpc = createViemRpc(config);
      return (input) => verifyEvent(input, { rpc, keccak256: viemKeccak256, config });
    },
  };
}

export const AnchorEnvironmentContext = createContext<AnchorEnvironment | null>(null);

let cached: AnchorEnvironment | null = null;

export function useAnchorEnvironment(): AnchorEnvironment {
  const provided = useContext(AnchorEnvironmentContext);
  if (provided) return provided;
  cached ??= defaultAnchorEnvironment();
  return cached;
}
