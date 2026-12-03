/**
 * Backup checksum (R-18.1 AC1). SHA-256 over the UTF-8 bytes of the canonical JSON
 * (`core/events/canonicalJson`) of every member except `checksum`. It detects corruption. It is
 * not a signature: anyone can change a file and recompute it.
 */
import { canonicalize } from '../events/canonicalJson';
import type { BackupBody, Sha256 } from './types';

const HEX64 = /^[0-9a-f]{64}$/;

export const isChecksum = (v: unknown): v is string => typeof v === 'string' && HEX64.test(v);

/**
 * Throws `CanonicalJsonError` when the body cannot be written in canonical form (a fraction, a
 * lone surrogate, keys that collide after NFC, nesting beyond the limit) and `Error` when the
 * injected function returns anything but 64 lower-case hex digits.
 */
export async function computeChecksum(body: BackupBody, sha256: Sha256): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalize(body));
  const digest = await sha256(bytes);
  if (!isChecksum(digest)) throw new Error('sha256 did not return 64 lower-case hex digits');
  return digest;
}
