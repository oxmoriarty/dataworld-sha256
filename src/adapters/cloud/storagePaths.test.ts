import { describe, expect, it } from 'vitest';
import {
  ForeignPathError,
  assertOwnPath,
  backupPath,
  ownFolder,
  parentFolder,
  sourceCsvPath,
} from './storagePaths';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const WORLD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FILE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('assertOwnPath', () => {
  it('accepts paths inside the own folder', () => {
    const p = `${ME}/${WORLD}/${FILE}.csv`;
    expect(assertOwnPath(ME, p)).toBe(p);
    expect(assertOwnPath(ME, `${ME}/${FILE}.dataworld.json.gz`)).toBe(
      `${ME}/${FILE}.dataworld.json.gz`,
    );
  });

  it.each([
    ['another user', `${OTHER}/${WORLD}/${FILE}.csv`],
    ['the folder itself', ME],
    ['the folder with a trailing slash', `${ME}/`],
    ['a path that only starts with the id', `${ME}x/${FILE}.csv`],
    ['no folder', `${FILE}.csv`],
    ['a leading slash', `/${ME}/${FILE}.csv`],
    ['dot dot', `${ME}/../${OTHER}/${FILE}.csv`],
    ['dot dot inside a name', `${ME}/a..b.csv`],
    ['a single dot segment', `${ME}/./${FILE}.csv`],
    ['an empty segment', `${ME}//${FILE}.csv`],
    ['a backslash', `${ME}\\${FILE}.csv`],
    ['an encoded separator', `${ME}/%2e%2e/${FILE}.csv`],
    ['a control character', `${ME}/a\u0000b.csv`],
    ['the other user, with own id later', `${OTHER}/${ME}/${FILE}.csv`],
  ])('rejects %s', (_label, path) => {
    expect(() => assertOwnPath(ME, path)).toThrow(ForeignPathError);
  });

  it('rejects a user id that is not a UUID, so no prefix can be built from it', () => {
    expect(() => assertOwnPath('', '/x')).toThrow(ForeignPathError);
    expect(() => assertOwnPath('../x', '../x/y')).toThrow(ForeignPathError);
    expect(() => ownFolder('a/b')).toThrow(ForeignPathError);
  });

  it('compares the user id exactly (no case folding)', () => {
    expect(() => assertOwnPath(WORLD, `${WORLD.toUpperCase()}/${FILE}.csv`)).toThrow(
      ForeignPathError,
    );
  });

  it('rejects non-string input', () => {
    expect(() => assertOwnPath(ME, undefined as unknown as string)).toThrow(ForeignPathError);
  });
});

describe('path builders', () => {
  it('build the layouts of design 4.4 and pass the guard', () => {
    expect(sourceCsvPath(ME, WORLD, FILE)).toBe(`${ME}/${WORLD}/${FILE}.csv`);
    expect(backupPath(ME, FILE, false)).toBe(`${ME}/${FILE}.dataworld.json`);
    expect(backupPath(ME, FILE, true)).toBe(`${ME}/${FILE}.dataworld.json.gz`);
    expect(ownFolder(ME)).toBe(ME);
    expect(ownFolder(ME, WORLD)).toBe(`${ME}/${WORLD}`);
    expect(parentFolder(ME, `${ME}/${WORLD}/${FILE}.csv`)).toBe(`${ME}/${WORLD}`);
  });

  it('refuse a world or file id that is not a UUID, and unsafe folder segments', () => {
    expect(() => sourceCsvPath(ME, '../x', FILE)).toThrow(ForeignPathError);
    expect(() => sourceCsvPath(ME, WORLD, 'a/b')).toThrow(ForeignPathError);
    expect(() => backupPath(ME, '..', true)).toThrow(ForeignPathError);
    expect(() => ownFolder(ME, '..')).toThrow(ForeignPathError);
    expect(() => ownFolder(ME, OTHER, '')).toThrow(ForeignPathError);
    expect(() => parentFolder(ME, `${OTHER}/x.csv`)).toThrow(ForeignPathError);
  });
});
