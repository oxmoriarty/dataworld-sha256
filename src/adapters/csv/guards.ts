/**
 * File guards for CSV import (R-2.2, R-14.5 AC3, design 5.10). They run on the main thread
 * before any parsing and check the content, not just the file name or MIME type. The limits are
 * the same for every user; they protect the browser, they are not per-user quotas.
 */
import { MAX_FILE_BYTES } from '../../core/ingest/limits';

export type GuardCode = 'file_empty' | 'file_too_large' | 'not_text';

export type GuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: GuardCode; readonly message: string };

/** Bytes inspected at the start of the file. */
export const SNIFF_BYTES = 64 * 1024;

/** A text file has almost no control characters; above this share it is treated as binary. */
export const MAX_CONTROL_RATIO = 0.02;

const MB = 1024 * 1024;

export function formatMegabytes(bytes: number): string {
  const mb = bytes / MB;
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(1);
}

const fail = (code: GuardCode, message: string): GuardResult => ({ ok: false, code, message });

/** Reads at most {@link SNIFF_BYTES} and checks that they look like UTF-8 text. */
export function sniffText(bytes: Uint8Array, atEnd: boolean): GuardResult {
  if (
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    return fail(
      'not_text',
      'This file starts with a UTF-16 byte order mark. Save it as UTF-8 CSV and try again.',
    );
  }
  if (bytes.includes(0)) {
    return fail(
      'not_text',
      'This file contains NUL bytes, so it is binary data and not a UTF-8 CSV text file.',
    );
  }
  let text: string;
  try {
    // stream: true keeps a multibyte sequence cut by the end of the slice from being an error.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: !atEnd });
  } catch {
    return fail(
      'not_text',
      'This file is not valid UTF-8 text. Save it as UTF-8 CSV and try again.',
    );
  }
  let control = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127) control++;
  }
  if (text.length > 0 && control / text.length > MAX_CONTROL_RATIO) {
    return fail(
      'not_text',
      `This file has ${String(control)} control characters in its first ${String(text.length)} characters, so it is binary data and not a CSV text file.`,
    );
  }
  return { ok: true };
}

export async function guardFile(file: Blob): Promise<GuardResult> {
  if (file.size > MAX_FILE_BYTES) {
    return fail(
      'file_too_large',
      `This file is larger than the ${formatMegabytes(MAX_FILE_BYTES)} MB the browser can parse safely (it is ${formatMegabytes(file.size)} MB).`,
    );
  }
  if (file.size === 0) {
    return fail('file_empty', 'This file is empty (0 bytes), so there is nothing to import.');
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  } catch {
    return fail('not_text', 'The browser could not read this file.');
  }
  return sniffText(bytes, file.size <= SNIFF_BYTES);
}
