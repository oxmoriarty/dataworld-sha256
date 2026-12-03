import type { Sha256 } from '../../core/backup';

/** SHA-256 of bytes as 64 lower-case hex digits, through Web Crypto. Needs a secure context in browsers. */
export const sha256Bytes: Sha256 = async (data) => {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};
