/**
 * Test-only second Keccak-256 (R-8.3 AC1): `js-sha3`, a devDependency written independently of
 * viem and its @noble/hashes. It must never be imported by production code. `keccak256` here is
 * the original Keccak padding; js-sha3's `sha3_256` is the NIST variant and is not used.
 */
import { keccak256 } from 'js-sha3';

export function referenceKeccak256(bytes: Uint8Array): `0x${string}` {
  return `0x${keccak256(bytes)}`;
}

/** js-sha3 encodes a string as UTF-8 itself, so this path does not share TextEncoder. */
export function referenceKeccak256OfText(text: string): `0x${string}` {
  return `0x${keccak256(text)}`;
}
