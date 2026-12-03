/**
 * Hashing and salt primitives for provenance events (R-8.3, R-8.4, design 10.5).
 *
 * Core must not import viem or use DOM globals, so Keccak-256 and the random source are
 * injected. `adapters/chain` supplies viem's keccak256 and `crypto.getRandomValues`.
 * Everything here is pure given those two functions, needs no wallet and makes no network call.
 *
 * Both injected functions are untrusted: their output is validated, and a malformed result is a
 * typed validation error, never a hash that could be stored.
 *
 * UTF-8: `TextEncoder` is a standard global (not a DOM global) and the boundary checker accepts
 * it in core. The canonical string never contains a lone surrogate (P11.1 rejects them), so the
 * encoding is well defined. Strings are NOT normalized here: callers hash the exact canonical
 * text that is stored, which is already NFC.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError } from '../result/errors';
import type { Hex32 } from './envelope';

/** Keccak-256 (the original Keccak padding, not NIST SHA3-256) of raw bytes, as 0x + 64 hex. */
export type Keccak256 = (bytes: Uint8Array) => string;
/** `n` cryptographically secure random bytes. */
export type RandomBytes = (n: number) => Uint8Array;

export const SALT_BYTES = 32;
const HEX32 = /^0x[0-9a-f]{64}$/;

export function isHex32(value: unknown): value is Hex32 {
  return typeof value === 'string' && HEX32.test(value);
}

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function bytesToHex(bytes: Uint8Array): `0x${string}` {
  let out = '0x';
  for (const b of bytes) out += (b < 16 ? '0' : '') + b.toString(16);
  return out as `0x${string}`;
}

/** Runs the injected function and checks that it returned lower-case 0x + 64 hex. */
export function applyKeccak(
  keccak256: Keccak256,
  bytes: Uint8Array,
): Result<Hex32, ValidationError> {
  let out: unknown;
  try {
    out = keccak256(bytes);
  } catch {
    return err(validation([{ field: 'keccak256', issue: 'threw' }]));
  }
  if (!isHex32(out)) return err(validation([{ field: 'keccak256', issue: 'invalid_output' }]));
  return ok(out);
}

/** eventHash = keccak256(utf8(canonicalJson)) (R-8.3). Displayed as 0x + 64 lower-case hex. */
export function hashCanonicalJson(
  canonicalJson: string,
  keccak256: Keccak256,
): Result<Hex32, ValidationError> {
  if (typeof canonicalJson !== 'string') {
    return err(validation([{ field: 'canonicalJson', issue: 'invalid' }]));
  }
  return applyKeccak(keccak256, utf8Bytes(canonicalJson));
}

/** True only when `keccak256(utf8(canonicalJson))` equals the stored `eventHash`. */
export function eventHashMatches(
  event: { readonly canonicalJson: string; readonly eventHash: string },
  keccak256: Keccak256,
): boolean {
  const h = hashCanonicalJson(event.canonicalJson, keccak256);
  return h.ok && h.value === event.eventHash;
}

/** A fresh 32-byte salt (R-8.4) as lower-case 0x + 64 hex. Rejects a source that misbehaves. */
export function generateSalt(randomBytes: RandomBytes): Result<Hex32, ValidationError> {
  let bytes: unknown;
  try {
    bytes = randomBytes(SALT_BYTES);
  } catch {
    return err(validation([{ field: 'salt', issue: 'source_failed' }]));
  }
  if (!(bytes instanceof Uint8Array) || bytes.length !== SALT_BYTES) {
    return err(validation([{ field: 'salt', issue: 'invalid_length' }]));
  }
  const hex = bytesToHex(bytes);
  if (!isHex32(hex)) return err(validation([{ field: 'salt', issue: 'invalid' }]));
  return ok(hex);
}
