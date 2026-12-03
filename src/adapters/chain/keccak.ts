/**
 * Production suppliers for the two functions core/events receives by injection (design 10.5).
 * viem's keccak256 is the original Keccak-256 (not NIST SHA3-256). `crypto.getRandomValues`
 * is the only random source for salts (R-8.4). Neither needs a wallet or a network.
 */
import { keccak256 } from 'viem';
import type { Keccak256, RandomBytes } from '../../core/events';

export const viemKeccak256: Keccak256 = (bytes) => keccak256(bytes, 'hex');

export const webCryptoRandomBytes: RandomBytes = (n) => {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
};
