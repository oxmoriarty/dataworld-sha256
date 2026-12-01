/**
 * Pure caching policy for the service worker (design 5.7, R-16.1). Nothing here touches the
 * Cache API, so every rule can be unit tested. The worker (`sw.ts`) only applies these rules.
 */

/** Only caches whose names start with these prefixes are ever created, read or deleted. */
export const SHELL_CACHE_PREFIX = 'dw-shell-';
export const RUNTIME_CACHE_PREFIX = 'dw-runtime-';

export interface PrecacheEntry {
  readonly url: string;
  readonly revision: string | null;
}

/** Small deterministic hash (FNV-1a, 32 bit) used to version caches from the precache list. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** The build id changes whenever any precached URL or revision changes. */
export function buildIdFor(entries: readonly PrecacheEntry[]): string {
  const canonical = entries
    .map((e) => `${e.url}@${e.revision ?? ''}`)
    .sort()
    .join('\n');
  return fnv1a(canonical);
}

export function shellCacheName(buildId: string): string {
  return `${SHELL_CACHE_PREFIX}${buildId}`;
}

export function runtimeCacheName(buildId: string): string {
  return `${RUNTIME_CACHE_PREFIX}${buildId}`;
}

/** Cache names owned by this worker that are not current. Names with other prefixes are kept. */
export function obsoleteCacheNames(allNames: readonly string[], buildId: string): string[] {
  const keep = new Set([shellCacheName(buildId), runtimeCacheName(buildId)]);
  return allNames.filter(
    (name) =>
      (name.startsWith(SHELL_CACHE_PREFIX) || name.startsWith(RUNTIME_CACHE_PREFIX)) &&
      !keep.has(name),
  );
}

/** Path segments that identify API-style traffic. Such requests are never cached. */
const NEVER_CACHED_SEGMENTS: readonly string[] = [
  'auth',
  'rest',
  'rpc',
  'storage',
  'functions',
  'realtime',
  'graphql',
  'api',
  'v1',
];

const NEVER_CACHED_HOST_PARTS: readonly string[] = ['supabase'];

/**
 * True for traffic that must never enter any cache: other origins, Supabase hosts, and
 * auth, REST, RPC, Storage, Functions or Realtime style paths.
 */
export function isNeverCachedUrl(url: URL, ownOrigin: string): boolean {
  if (url.origin !== ownOrigin) return true;
  const host = url.hostname.toLowerCase();
  if (NEVER_CACHED_HOST_PARTS.some((part) => host.includes(part))) return true;
  const segments = url.pathname.toLowerCase().split('/').filter(Boolean);
  return segments.some((segment) => NEVER_CACHED_SEGMENTS.includes(segment));
}

export type RuntimeAssetKind = 'script' | 'style' | 'sample';

const ASSET_PATTERN = /^assets\/[A-Za-z0-9._-]+\.(js|css)$/;
const SAMPLE_PATTERN = /^samples\/[A-Za-z0-9._-]+\.csv$/;

/**
 * Classifies a request URL as a runtime-cache candidate: same-origin, no query string or
 * fragment, and either a hashed build asset under `assets/` (lazy protected bundles) or a
 * sample CSV under `samples/`. Everything else returns null. `scopePath` is the worker scope
 * path, for example `/`.
 */
export function runtimeAssetKind(
  url: URL,
  ownOrigin: string,
  scopePath: string,
): RuntimeAssetKind | null {
  if (isNeverCachedUrl(url, ownOrigin)) return null;
  if (url.search !== '' || url.hash !== '') return null;
  if (!url.pathname.startsWith(scopePath)) return null;
  const relative = url.pathname.slice(scopePath.length);
  const asset = ASSET_PATTERN.exec(relative);
  if (asset) return asset[1] === 'js' ? 'script' : 'style';
  if (SAMPLE_PATTERN.test(relative)) return 'sample';
  return null;
}

/**
 * A response may enter the runtime cache only when it is a complete, same-origin, successful
 * answer whose content type matches the kind of asset requested. The content type check stops a
 * host that rewrites unknown paths to `index.html` from filling the cache with HTML.
 */
export function isCacheableRuntimeResponse(
  response: Pick<Response, 'status' | 'type' | 'headers'>,
  kind: RuntimeAssetKind,
): boolean {
  if (response.status !== 200 || response.type !== 'basic') return false;
  const cacheControl = (response.headers.get('cache-control') ?? '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) return false;
  if ((response.headers.get('vary') ?? '').includes('*')) return false;
  if (response.headers.has('set-cookie')) return false;
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('html')) return false;
  switch (kind) {
    case 'script':
      return contentType.includes('javascript');
    case 'style':
      return contentType.includes('text/css');
    case 'sample':
      return (
        contentType.includes('csv') ||
        contentType.includes('text/plain') ||
        contentType.includes('application/octet-stream')
      );
  }
}
