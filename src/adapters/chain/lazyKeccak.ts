/**
 * The production Keccak-256, loaded on first use. `viem` must stay out of the entry bundle
 * (`scripts/boundaries.repo.test.ts`), so code in the entry closure that needs a hash by default
 * (the device and memory repositories) loads it through a dynamic import. Callers that already
 * hold a Keccak-256 inject it and never reach this module's import.
 */
import type { Keccak256 } from '../../core/events';

let loaded: Promise<Keccak256> | null = null;

export function loadKeccak256(): Promise<Keccak256> {
  loaded ??= import('./keccak').then((m) => m.viemKeccak256);
  // A failed load (for example an offline chunk fetch) must not be cached.
  loaded.catch(() => {
    loaded = null;
  });
  return loaded;
}
