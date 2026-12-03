import { useState, useSyncExternalStore } from 'react';
import { currentAnchoringAvailability } from '../../adapters/chain/env';
import { viemKeccak256 } from '../../adapters/chain/keccak';
import { createViemRpc } from '../../adapters/chain/publicClient';
import { verifyEvent } from '../../adapters/chain/verifyEvent';
import { VerifierPanel } from './verify/VerifierPanel';

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

const getOnline = (): boolean => navigator.onLine;

/**
 * `/app/verify`: the standalone verifier. It uses the public chain client only. Nothing from
 * the cloud adapter is reachable from here (boundary rule `verifier-imports-cloud`).
 */
export default function VerifyView() {
  const online = useSyncExternalStore(subscribeOnline, getOnline, () => true);
  const [verifier] = useState(() => {
    const availability = currentAnchoringAvailability();
    if (!availability.available) {
      return { unavailableReason: availability.message, verify: null };
    }
    const rpc = createViemRpc(availability.config);
    return {
      unavailableReason: null,
      verify: (input: Parameters<typeof verifyEvent>[0]) =>
        verifyEvent(input, { rpc, keccak256: viemKeccak256, config: availability.config }),
    };
  });
  return (
    <VerifierPanel
      unavailableReason={verifier.unavailableReason}
      online={online}
      verify={
        verifier.verify ??
        (() => Promise.reject(new Error('Verification is not available in this build.')))
      }
    />
  );
}
