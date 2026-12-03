/**
 * Reads `vercel.json` and answers the two questions the repository tests and the CSP smoke server
 * ask of it: which headers does a path get, and is a path rewritten to `index.html`.
 *
 * Vercel matches `source` as an anchored path pattern. The sources used in this repository are
 * either an exact path or a path with one regular-expression group, so they are turned into an
 * anchored `RegExp` here. This is a model of that matching for our own file and not a copy of
 * Vercel's matcher; `docs/vercel.md` says the first preview deployment must confirm it.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface VercelHeader {
  readonly key: string;
  readonly value: string;
}
export interface VercelHeaderRule {
  readonly source: string;
  readonly headers: readonly VercelHeader[];
}
export interface VercelRewrite {
  readonly source: string;
  readonly destination: string;
}
export interface VercelConfig {
  readonly framework?: string | null;
  readonly installCommand?: string;
  readonly buildCommand?: string;
  readonly outputDirectory?: string;
  readonly rewrites?: readonly VercelRewrite[];
  readonly headers?: readonly VercelHeaderRule[];
  readonly [key: string]: unknown;
}

export function loadVercelConfig(root: string): VercelConfig {
  return JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')) as VercelConfig;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export function sourceToRegExp(source: string): RegExp {
  return new RegExp(`^${source.includes('(') ? source : escapeRegExp(source)}$`, 'u');
}

/** Headers for a path. Every matching rule applies, in file order; a later rule wins per key. */
export function headersFor(config: VercelConfig, pathname: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const rule of config.headers ?? []) {
    if (!sourceToRegExp(rule.source).test(pathname)) continue;
    for (const h of rule.headers) out.set(h.key.toLowerCase(), h.value);
  }
  return out;
}

/** The destination of the first matching rewrite, or null. Existing files are served before this. */
export function rewriteFor(config: VercelConfig, pathname: string): string | null {
  for (const rule of config.rewrites ?? []) {
    if (sourceToRegExp(rule.source).test(pathname)) return rule.destination;
  }
  return null;
}

/** `Content-Security-Policy` text as directive name to source list. */
export function parseCsp(value: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of value.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/u);
    if (name === undefined || name === '') continue;
    out.set(name.toLowerCase(), sources);
  }
  return out;
}
