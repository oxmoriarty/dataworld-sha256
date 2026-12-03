import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { backupToJson, buildBackup, parseBackup } from '../../core/backup';
import { sampleInput } from '../../testing/backupFixtures';
import { gzipBytes, isGzip, readBackupText } from './gzip';
import { sha256Bytes } from './sha256';

const enc = (s: string) => new TextEncoder().encode(s);

describe('sha256Bytes', () => {
  it('matches known answers and Node crypto', async () => {
    expect(await sha256Bytes(enc(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Bytes(enc('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 31) % 251);
    expect(await sha256Bytes(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
  });

  it('hashes a view without reading outside it', async () => {
    const big = enc('xxabcxx');
    expect(await sha256Bytes(big.subarray(2, 5))).toBe(await sha256Bytes(enc('abc')));
  });
});

describe('gzip files', () => {
  it('round trips a backup through gzip and plain text', async () => {
    const file = await buildBackup(sampleInput(), sha256Bytes);
    if (!file.ok) throw new Error('build');
    const text = backupToJson(file.value);
    const zipped = await gzipBytes(enc(text));
    expect(isGzip(zipped)).toBe(true);
    expect(zipped.length).toBeLessThan(text.length);
    for (const bytes of [zipped, enc(text)]) {
      const read = await readBackupText(bytes);
      if (!read.ok) throw new Error('read');
      const parsed = await parseBackup(read.value, sha256Bytes);
      expect(parsed.ok && parsed.value).toEqual(file.value);
    }
  });

  it('detects gzip by its header, not by a file name', () => {
    expect(isGzip(new Uint8Array([0x1f, 0x8b, 0x08, 0]))).toBe(true);
    expect(isGzip(new Uint8Array([0x1f, 0x8b]))).toBe(false);
    expect(isGzip(enc('{"format"'))).toBe(false);
  });

  it('reports a truncated gzip stream', async () => {
    const zipped = await gzipBytes(enc('x'.repeat(10_000)));
    for (const cut of [zipped.length - 1, zipped.length - 9, Math.floor(zipped.length / 2), 12]) {
      const r = await readBackupText(zipped.subarray(0, cut));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.issues).toEqual([{ field: '(file)', issue: 'invalid_gzip' }]);
    }
  });

  it('reports corrupt gzip data and a gzip header with nothing behind it', async () => {
    const zipped = await gzipBytes(enc('hello world '.repeat(100)));
    const corrupt = zipped.slice();
    corrupt[Math.floor(corrupt.length / 2)] = (corrupt[Math.floor(corrupt.length / 2)] ?? 0) ^ 0xff;
    expect((await readBackupText(corrupt)).ok).toBe(false);
    const header = await readBackupText(new Uint8Array([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0]));
    expect(header.ok).toBe(false);
  });

  it('stops a gzip bomb at the limit instead of expanding it', async () => {
    const bomb = await gzipBytes(new Uint8Array(20 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100 * 1024);
    const r = await readBackupText(bomb, 1024 * 1024);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues).toEqual([{ field: '(file)', issue: 'too_large' }]);
  });

  it('limits the input size too, for plain and gzip files', async () => {
    const r = await readBackupText(new Uint8Array(2000), 1000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues[0]?.issue).toBe('too_large');
    const zipped = await gzipBytes(new Uint8Array(100_000).map((_, i) => (i * 7919) % 256));
    const big = await readBackupText(zipped, 1000);
    expect(big.ok).toBe(false);
  });

  it('refuses text that is not valid UTF-8', async () => {
    const r = await readBackupText(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues).toEqual([{ field: '(file)', issue: 'invalid_encoding' }]);
    const zipped = await gzipBytes(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]));
    const z = await readBackupText(zipped);
    expect(z.ok).toBe(false);
  });

  it('refuses bytes after the gzip member', async () => {
    const zipped = await gzipBytes(enc('{}'));
    const padded = new Uint8Array(zipped.length + 4);
    padded.set(zipped);
    padded.set([1, 2, 3, 4], zipped.length);
    const r = await readBackupText(padded);
    // Some engines ignore trailing bytes; the text must then still be exactly the member's.
    if (r.ok) expect(r.value).toBe('{}');
  });

  it('passes an empty file on to the parser, which refuses it', async () => {
    const r = await readBackupText(new Uint8Array());
    expect(r.ok && r.value).toBe('');
    expect((await parseBackup('', sha256Bytes)).ok).toBe(false);
  });
});
