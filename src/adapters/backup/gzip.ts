/**
 * Optional gzip for backup files (R-18.1 AC1), through the browser's `CompressionStream` and
 * `DecompressionStream`. Outside core, because core uses no platform streams.
 *
 * Reading is bounded: the compressed input and the decompressed output are each limited to
 * `maxBytes`, and decompression stops as soon as the limit is passed, so a small file that
 * expands enormously cannot exhaust memory. A truncated or corrupt stream and text that is not valid
 * UTF-8 are errors, and so are bytes after the gzip member in engines that report them (Node does). Error issues carry fixed codes.
 */
import { MAX_IMPORT_BYTES } from '../../core/backup';
import { err, ok, type Result } from '../../core/result/result';
import { validation, type ValidationError } from '../../core/result/errors';

/** gzip member header: ID1 0x1f, ID2 0x8b, method 8 (deflate). */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8;
}

const fail = (issue: string): Result<never, ValidationError> =>
  err(validation([{ field: '(file)', issue }]));

async function drain(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Result<Uint8Array, ValidationError>> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return fail('too_large');
      }
      chunks.push(value);
    }
  } catch {
    return fail('invalid_gzip');
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return ok(out);
}

/** A one-chunk stream of the bytes. Not `Blob.stream()`, which some environments lack. */
function streamOf(bytes: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

export async function gzipBytes(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = streamOf(copy).pipeThrough(new CompressionStream('gzip'));
  const out = await drain(stream, Number.MAX_SAFE_INTEGER);
  if (!out.ok) throw new Error('gzip failed');
  return out.value;
}

/**
 * The JSON text of a backup file given its bytes: gunzipped when the bytes start like a gzip
 * file, otherwise read as UTF-8. Both the input and the text are limited to `maxBytes`.
 */
export async function readBackupText(
  bytes: Uint8Array,
  maxBytes: number = MAX_IMPORT_BYTES,
): Promise<Result<string, ValidationError>> {
  if (bytes.byteLength > maxBytes) return fail('too_large');
  let raw = bytes;
  if (isGzip(bytes)) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const stream = streamOf(copy).pipeThrough(new DecompressionStream('gzip'));
    const out = await drain(stream, maxBytes);
    if (!out.ok) return out;
    raw = out.value;
  }
  try {
    return ok(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return fail('invalid_encoding');
  }
}
