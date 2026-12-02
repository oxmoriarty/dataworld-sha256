import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from '../../core/ingest/limits';
import { guardFile } from './guards';

const blob = (parts: BlobPart[]): Blob => new Blob(parts);
const text = (s: string): Blob => blob([s]);

/** A Blob-like stub of any size that never allocates its content. */
function sized(size: number, head = 'a,b\n1,2\n'): Blob {
  const bytes = new TextEncoder().encode(head);
  return {
    size,
    slice: (start = 0, end = size) => new Blob([bytes.slice(start, end)]),
  } as unknown as Blob;
}

describe('guardFile', () => {
  it('accepts ordinary CSV text, with and without a BOM', async () => {
    expect(await guardFile(text('id,name\n1,a\n'))).toEqual({ ok: true });
    expect(await guardFile(blob([new Uint8Array([0xef, 0xbb, 0xbf]), 'id\n1']))).toEqual({
      ok: true,
    });
  });

  it('accepts exactly 10 MB and rejects 10 MB + 1 byte', async () => {
    expect(await guardFile(sized(MAX_FILE_BYTES))).toEqual({ ok: true });
    const r = await guardFile(sized(MAX_FILE_BYTES + 1));
    expect(r).toMatchObject({ ok: false, code: 'file_too_large' });
    expect(r.ok ? '' : r.message).toContain('10 MB');
  });

  it('checks the size before reading any content', async () => {
    const huge = {
      size: MAX_FILE_BYTES + 1,
      slice: () => {
        throw new Error('read');
      },
    };
    expect(await guardFile(huge as unknown as Blob)).toMatchObject({ code: 'file_too_large' });
  });

  it('rejects an empty file', async () => {
    expect(await guardFile(blob([]))).toMatchObject({ ok: false, code: 'file_empty' });
  });

  it('rejects binary content whatever the file name', async () => {
    const bytes = new Uint8Array(2000).map((_, i) => (i * 37) % 256);
    const file = new File([bytes], 'data.csv', { type: 'text/csv' });
    const r = await guardFile(file);
    expect(r).toMatchObject({ ok: false, code: 'not_text' });
    expect(r.ok ? '' : r.message).toMatch(/binary|UTF-8/);
  });

  it('rejects NUL bytes, UTF-16 and invalid UTF-8', async () => {
    expect(await guardFile(blob([new Uint8Array([0x61, 0, 0x62])]))).toMatchObject({
      code: 'not_text',
    });
    const utf16 = new Uint8Array([0xff, 0xfe, ...[0x61, 0, 0x2c, 0, 0x62, 0]]);
    expect(await guardFile(blob([utf16]))).toMatchObject({ code: 'not_text' });
    expect(await guardFile(blob([new Uint8Array([0x61, 0xff, 0xfe, 0x62])]))).toMatchObject({
      code: 'not_text',
    });
  });

  it('rejects text with many control characters', async () => {
    const r = await guardFile(text('\u0001\u0002\u0003\u0004abc'));
    expect(r).toMatchObject({ code: 'not_text' });
  });

  it('accepts exactly 2% control characters and rejects just above', async () => {
    const withControls = (n: number) => '\u0001'.repeat(n) + 'a'.repeat(100 - n);
    expect(await guardFile(text(withControls(2)))).toEqual({ ok: true });
    expect(await guardFile(text(withControls(3)))).toMatchObject({ ok: false, code: 'not_text' });
  });

  it('does not reject a multibyte character cut at the end of the sniffed slice', async () => {
    const head = 'a'.repeat(64 * 1024 - 1) + '€';
    expect(await guardFile(text(head + '\nmore'))).toEqual({ ok: true });
  });

  it('never mentions a quota', async () => {
    for (const f of [sized(MAX_FILE_BYTES + 1), blob([]), blob([new Uint8Array([0])])]) {
      const r = await guardFile(f);
      expect(r.ok ? '' : r.message.toLowerCase()).not.toContain('quota');
    }
  });
});
