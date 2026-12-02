/**
 * Return-path sanitiser for `?next=` (R-13.2). Only same-origin paths that are `/app` or start
 * with `/app/` are accepted. Anything else yields null and the caller falls back to `/app`.
 *
 * The input is what `URLSearchParams.get` returns, so it has been percent-decoded once already.
 * The check therefore rejects a value that still decodes into something unsafe (double encoding).
 */

const MAX_LENGTH = 512;
const DUMMY_ORIGIN = 'http://dataworld.invalid';

/** Control characters, whitespace of any kind, and backslashes. */
/* eslint-disable no-control-regex */
const FORBIDDEN =
  /[\u0000-\u0020\u007f-\u00a0\\\u1680\u2000-\u200f\u2028-\u202f\u205f-\u2064\u3000\ufeff]/u;

/* eslint-enable no-control-regex */

function isAppPath(pathname: string): boolean {
  return pathname === '/app' || pathname.startsWith('/app/');
}

function hasDotSegment(path: string): boolean {
  return path.split('/').some((segment) => segment === '.' || segment === '..');
}

/** Validates one string view of the path: shape only, no decoding. */
function plainlySafe(value: string): boolean {
  if (FORBIDDEN.test(value)) return false;
  return value.startsWith('/') && !value.startsWith('//') && !hasDotSegment(value);
}

function pathPartOf(value: string): string {
  return value.split(/[?#]/, 1)[0] ?? '';
}

/** Returns a normalised `/app...` path with its query string, or null when the value is unsafe. */
export function sanitizeNext(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value.length > MAX_LENGTH) return null;
  if (FORBIDDEN.test(value) || !plainlySafe(pathPartOf(value))) return null;

  // A path that was encoded twice looks harmless above. Decode the path once more and check
  // again. The query string is left alone: encoded spaces there are legitimate and stay under /app.
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathPartOf(value));
  } catch {
    return null;
  }
  if (!plainlySafe(decodedPath)) return null;

  let url: URL;
  try {
    url = new URL(value, DUMMY_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== DUMMY_ORIGIN || !isAppPath(url.pathname)) return null;
  if (hasDotSegment(url.pathname)) return null;
  return url.pathname + url.search;
}

/** Reads and sanitises `next` from a query string such as `?next=%2Fapp%2Fexplorer`. */
export function readNext(search: string): string | null {
  return sanitizeNext(new URLSearchParams(search).get('next'));
}
