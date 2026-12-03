/**
 * Finds markup in the production HTML that the Content Security Policy in `vercel.json` would
 * block: inline scripts and styles, inline event handlers, `style` attributes, `javascript:` URLs
 * and resources from another origin. The policy has no `'unsafe-inline'` and no `'unsafe-eval'`,
 * so any finding here means the page would break under it.
 *
 * This is a static check of the HTML. The browser run in `e2e/csp-smoke.spec.ts` covers what
 * scripts do after they load.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface CspFinding {
  readonly file: string;
  readonly problem: string;
}

const TAG = /<([a-z][a-z0-9-]*)\b([^>]*)>/giu;
const ATTRIBUTE = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/gu;
const JSON_TYPES = /^(?:application\/json|application\/ld\+json)$/iu;

function attributesOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(ATTRIBUTE)) {
    const name = (m[1] ?? '').toLowerCase();
    if (name !== '' && !out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

/** True for an absolute or protocol-relative URL, which is outside `'self'` unless same-origin. */
const isForeign = (url: string): boolean => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(url.trim());

export function findCspBlockers(html: string, file = 'index.html'): CspFinding[] {
  const findings: CspFinding[] = [];
  const add = (problem: string): void => {
    findings.push({ file, problem });
  };
  for (const m of html.matchAll(TAG)) {
    const tag = (m[1] ?? '').toLowerCase();
    const attrs = attributesOf(m[2] ?? '');
    if (tag === 'script') {
      const src = attrs.get('src');
      if (src === undefined) {
        if (!JSON_TYPES.test(attrs.get('type') ?? '')) add('inline <script> (no src)');
      } else if (isForeign(src)) add('<script> from another origin');
    } else if (tag === 'style') {
      add('inline <style> element');
    } else if (tag === 'link') {
      const href = attrs.get('href') ?? '';
      if (isForeign(href)) add(`<link> to another origin (${attrs.get('rel') ?? 'no rel'})`);
    } else if (tag === 'img') {
      const src = attrs.get('src') ?? '';
      if (isForeign(src) && !/^data:/iu.test(src)) add('<img> from another origin');
    } else if (tag === 'iframe' || tag === 'object' || tag === 'embed') {
      add(`<${tag}> element`);
    } else if (tag === 'form') {
      if (isForeign(attrs.get('action') ?? '')) add('<form> posting to another origin');
    }
    if (attrs.has('style')) add(`style attribute on <${tag}>`);
    for (const name of attrs.keys()) {
      if (/^on[a-z]+$/u.test(name)) add(`inline event handler "${name}" on <${tag}>`);
    }
    for (const attr of ['href', 'src', 'action']) {
      if (/^\s*javascript:/iu.test(attrs.get(attr) ?? '')) add(`javascript: URL in ${attr}`);
    }
  }
  return findings;
}

function htmlFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...htmlFiles(full));
    else if (/\.html?$/iu.test(entry.name)) out.push(full);
  }
  return out;
}

export function checkDistCsp(dist: string): { findings: CspFinding[]; files: number } {
  const files = htmlFiles(dist);
  const findings: CspFinding[] = [];
  for (const file of files) {
    const relative = path.relative(dist, file).split(path.sep).join('/');
    findings.push(...findCspBlockers(fs.readFileSync(file, 'utf8'), relative));
  }
  return { findings, files: files.length };
}
