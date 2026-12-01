import { describe, expect, it } from 'vitest';
import {
  buildIdFor,
  isCacheableRuntimeResponse,
  isNeverCachedUrl,
  obsoleteCacheNames,
  runtimeAssetKind,
  runtimeCacheName,
  shellCacheName,
} from './policy';

const ORIGIN = 'https://app.example';
const kind = (href: string) => runtimeAssetKind(new URL(href), ORIGIN, '/');
const res = (init: { status?: number; type?: ResponseType; headers?: Record<string, string> }) => ({
  status: init.status ?? 200,
  type: init.type ?? 'basic',
  headers: new Headers(init.headers),
});

describe('runtimeAssetKind', () => {
  it('accepts same-origin hashed assets and sample CSV files', () => {
    expect(kind(`${ORIGIN}/assets/Dashboard-abc123.js`)).toBe('script');
    expect(kind(`${ORIGIN}/assets/index-abc.css`)).toBe('style');
    expect(kind(`${ORIGIN}/samples/world-entities.csv`)).toBe('sample');
  });

  it.each([
    'https://evil.example/assets/x.js',
    'https://abc.supabase.co/assets/x.js',
    `${ORIGIN}/auth/v1/token`,
    `${ORIGIN}/rest/v1/worlds`,
    `${ORIGIN}/rpc/anchor`,
    `${ORIGIN}/storage/v1/object/x.csv`,
    `${ORIGIN}/assets/auth/x.js`,
    `${ORIGIN}/api/assets/x.js`,
    `${ORIGIN}/assets/x.js?token=1`,
    `${ORIGIN}/assets/x.json`,
    `${ORIGIN}/assets/nested/x.js`,
    `${ORIGIN}/samples/x.json`,
    `${ORIGIN}/app/explorer`,
    `${ORIGIN}/index.html`,
    `${ORIGIN}/.env`,
  ])('rejects %s', (href) => {
    expect(kind(href)).toBeNull();
  });
});

describe('isNeverCachedUrl', () => {
  it('flags other origins and API style paths', () => {
    expect(isNeverCachedUrl(new URL('https://x.example/a.js'), ORIGIN)).toBe(true);
    expect(isNeverCachedUrl(new URL(`${ORIGIN}/auth/v1/user`), ORIGIN)).toBe(true);
    expect(isNeverCachedUrl(new URL(`${ORIGIN}/assets/a.js`), ORIGIN)).toBe(false);
  });
});

describe('isCacheableRuntimeResponse', () => {
  const js = { 'content-type': 'text/javascript' };
  it('accepts a complete same-origin response of the right type', () => {
    expect(isCacheableRuntimeResponse(res({ headers: js }), 'script')).toBe(true);
    expect(
      isCacheableRuntimeResponse(res({ headers: { 'content-type': 'text/csv' } }), 'sample'),
    ).toBe(true);
    expect(
      isCacheableRuntimeResponse(res({ headers: { 'content-type': 'text/css' } }), 'style'),
    ).toBe(true);
  });

  it.each([
    ['opaque', res({ type: 'opaque', status: 0, headers: js })],
    ['cors', res({ type: 'cors', headers: js })],
    ['404', res({ status: 404, headers: js })],
    ['206 partial', res({ status: 206, headers: js })],
    ['500', res({ status: 500, headers: js })],
    ['html fallback', res({ headers: { 'content-type': 'text/html' } })],
    ['no content type', res({})],
    ['no-store', res({ headers: { ...js, 'cache-control': 'no-store' } })],
    ['private', res({ headers: { ...js, 'cache-control': 'private' } })],
    ['vary star', res({ headers: { ...js, vary: '*' } })],
    ['set-cookie', res({ headers: { ...js, 'set-cookie': 'a=b' } })],
    ['json', res({ headers: { 'content-type': 'application/json' } })],
  ])('rejects %s', (_name, response) => {
    expect(isCacheableRuntimeResponse(response, 'script')).toBe(false);
  });

  it('rejects a script served as css', () => {
    expect(isCacheableRuntimeResponse(res({ headers: js }), 'style')).toBe(false);
  });
});

describe('cache versioning', () => {
  const a = [{ url: 'index.html', revision: 'r1' }];
  const b = [{ url: 'index.html', revision: 'r2' }];

  it('derives a stable id that changes with the precache list', () => {
    expect(buildIdFor(a)).toBe(buildIdFor([...a]));
    expect(buildIdFor(a)).not.toBe(buildIdFor(b));
  });

  it('only reports obsolete caches that this worker owns', () => {
    const id = buildIdFor(b);
    const names = [
      shellCacheName(buildIdFor(a)),
      runtimeCacheName(buildIdFor(a)),
      shellCacheName(id),
      runtimeCacheName(id),
      'workbox-precache-v2',
      'dataworld:user-1',
      'other-app',
    ];
    expect(obsoleteCacheNames(names, id)).toEqual([
      shellCacheName(buildIdFor(a)),
      runtimeCacheName(buildIdFor(a)),
    ]);
  });
});
