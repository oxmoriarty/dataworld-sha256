/**
 * `vercel.json` checks (P14.3, R-19.2 AC1, R-19.7, design 12.5, 12.8, 3.6). Parses the file the
 * way a deployment reads it and asserts the static build settings, the single-page-app rewrite, the
 * security headers and the content security policy.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BASE_RPC_URL } from '../src/adapters/chain/constants.ts';
import { routes } from '../src/app/routes.ts';
import { checkDistCsp, findCspBlockers } from './lib/csp-dist.ts';
import { headersFor, loadVercelConfig, parseCsp, rewriteFor } from './lib/vercel-config.ts';

const root = path.resolve(import.meta.dirname, '..');
const config = loadVercelConfig(root);

function csp(pathname = '/'): Map<string, string[]> {
  const value = headersFor(config, pathname).get('content-security-policy');
  if (value === undefined) throw new Error(`no CSP for ${pathname}`);
  return parseCsp(value);
}

describe('vercel.json build settings', () => {
  it('is a static build with no framework preset and only dist/ as the output', () => {
    expect(config.framework).toBeNull();
    expect(config.outputDirectory).toBe('dist');
    expect(config.buildCommand).toBe('npm run build');
    expect(config.installCommand).toBe('npm ci');
  });

  it('defines no functions, no redirects to other hosts and no environment values', () => {
    for (const key of ['functions', 'crons', 'env', 'build', 'redirects', 'regions', 'routes']) {
      expect(key in config, key).toBe(false);
    }
    expect(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).not.toMatch(
      /sb_secret|service_role|VITE_|eyJ[A-Za-z0-9_-]{10,}/u,
    );
  });

  it('builds with the script the repository checks (configuration check, typecheck, vite build)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.build).toContain('check:supabase-env');
    expect(pkg.scripts.build).toContain('vite build');
  });
});

describe('vercel.json single-page-app rewrite', () => {
  const rewritten = (p: string): boolean => rewriteFor(config, p) === '/index.html';

  it('has one rewrite, to index.html', () => {
    expect(config.rewrites).toHaveLength(1);
    expect(config.rewrites?.[0]?.destination).toBe('/index.html');
  });

  it('rewrites every route of the route table, and unknown app paths, to index.html', () => {
    for (const route of routes) expect(rewritten(route.path), route.path).toBe(true);
    for (const p of ['/app/verify', '/app/explorer', '/nope', '/app/unknown/deep/path', '/a-b_c']) {
      expect(rewritten(p), p).toBe(true);
    }
  });

  it('never rewrites assets, the service worker, the manifest, icons or the sample files', () => {
    for (const p of [
      '/assets/index-abc123.js',
      '/assets/index-abc123.css',
      '/assets/missing-chunk.js',
      '/assets/',
      '/sw.js',
      '/manifest.webmanifest',
      '/manifest.json',
      '/favicon.ico',
      '/favicon.svg',
      '/icons/icon-192.png',
      '/icons/anything',
      '/samples/entities.csv',
      '/samples/relationships.csv',
      '/robots.txt',
    ]) {
      expect(rewritten(p), p).toBe(false);
    }
  });

  it('does not rewrite a request for a file with an extension, so a missing file stays a 404', () => {
    for (const p of ['/app/data.json', '/missing.js', '/missing.css', '/x.map', '/.env']) {
      expect(rewritten(p), p).toBe(false);
    }
  });

  it('does not rewrite the service worker even though it sits at the scope root', () => {
    // `src/app/pwa` registers `/sw.js` with scope `/` (docs/offline-shell.md).
    const client = fs.readFileSync(path.join(root, 'src/app/pwa/serviceWorkerClient.ts'), 'utf8');
    expect(client).toContain("scope: '/'");
    expect(rewritten('/sw.js')).toBe(false);
  });
});

describe('vercel.json security headers', () => {
  const all = headersFor(config, '/');

  it('sends the required headers on every path, including assets and the worker', () => {
    for (const p of ['/', '/app/verify', '/assets/index-x.js', '/sw.js', '/samples/entities.csv']) {
      const h = headersFor(config, p);
      for (const key of [
        'content-security-policy',
        'x-content-type-options',
        'referrer-policy',
        'permissions-policy',
        'strict-transport-security',
        'x-frame-options',
      ]) {
        expect(h.has(key), `${p} ${key}`).toBe(true);
      }
    }
  });

  it('sets nosniff, a strict referrer policy, frame denial and HSTS', () => {
    expect(all.get('x-content-type-options')).toBe('nosniff');
    expect(all.get('referrer-policy')).toBe('no-referrer');
    expect(all.get('x-frame-options')).toBe('DENY');
    const hsts = all.get('strict-transport-security') ?? '';
    expect(hsts).toMatch(/max-age=(\d+)/u);
    expect(Number(/max-age=(\d+)/u.exec(hsts)?.[1])).toBeGreaterThanOrEqual(31_536_000);
  });

  it('turns off powerful browser features the app does not use', () => {
    const policy = all.get('permissions-policy') ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
      expect(policy, feature).toContain(`${feature}=()`);
    }
  });

  it('keeps hashed assets cacheable for a year and the worker revalidated', () => {
    expect(headersFor(config, '/assets/index-x.js').get('cache-control')).toContain('immutable');
    expect(headersFor(config, '/sw.js').get('cache-control')).toBe('no-cache');
    expect(headersFor(config, '/').has('cache-control')).toBe(false);
  });
});

describe('content security policy (R-19.2 AC1, design 12.5)', () => {
  const policy = csp();

  it('has no unsafe-inline, unsafe-eval, wildcard or http source anywhere', () => {
    for (const [name, sources] of policy) {
      for (const s of sources) {
        expect(s, `${name} ${s}`).not.toMatch(/unsafe-|^\*$|^https?:$|^http:|^ws:|^wss:|^blob:/u);
      }
    }
  });

  it('falls back to the app origin and allows scripts, styles, workers and fonts only from it', () => {
    expect(policy.get('default-src')).toEqual(["'self'"]);
    expect(policy.get('script-src')).toEqual(["'self'"]);
    expect(policy.get('style-src')).toEqual(["'self'"]);
    expect(policy.get('worker-src')).toEqual(["'self'"]);
    expect(policy.get('font-src')).toEqual(["'self'"]);
    expect(policy.get('manifest-src')).toEqual(["'self'"]);
  });

  it('allows images from the app and data: URIs (EIP-6963 wallet icons) and nothing else', () => {
    expect(policy.get('img-src')).toEqual(["'self'", 'data:']);
  });

  it('allows connections only to the app, Supabase and the Base Sepolia RPC host', () => {
    const sources = policy.get('connect-src') ?? [];
    expect(sources[0]).toBe("'self'");
    const rest = sources.slice(1);
    expect(rest).toContain(new URL(DEFAULT_BASE_RPC_URL).origin);
    const supabase = rest.filter((s) => s.endsWith('.supabase.co'));
    expect(supabase).toHaveLength(1);
    // Either one project host (preferred) or the Supabase domain wildcard (see docs/vercel.md).
    expect(supabase[0]).toMatch(/^https:\/\/(?:\*|[a-z0-9]{20})\.supabase\.co$/u);
    expect(rest).toHaveLength(2);
    for (const s of rest) expect(s).toMatch(/^https:\/\/[a-z0-9.*-]+$/u);
  });

  it('forbids plugins, frames, base tag changes and foreign form targets', () => {
    expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('base-uri')).toEqual(["'self'"]);
    expect(policy.get('form-action')).toEqual(["'self'"]);
  });

  it('is the same on every path', () => {
    for (const p of ['/app/explorer', '/assets/x.js', '/sw.js']) {
      expect([...csp(p)]).toEqual([...policy]);
    }
  });

  it('allows the public Base Sepolia RPC default the app falls back to', () => {
    expect(DEFAULT_BASE_RPC_URL).toBe('https://sepolia.base.org');
    expect(policy.get('connect-src')).toContain('https://sepolia.base.org');
  });
});

describe('production build under the policy', () => {
  it('flags inline scripts and styles, handlers, style attributes and foreign resources', () => {
    const bad = `<!doctype html><html><head>
      <script>alert(1)</script>
      <script src="https://cdn.example/x.js"></script>
      <style>body{color:red}</style>
      <link rel="stylesheet" href="https://fonts.example/f.css">
    </head><body onload="x()"><div style="color:red"></div>
      <a href="javascript:alert(1)">x</a><img src="//evil.example/p.png"><iframe src="/x"></iframe>
    </body></html>`;
    const problems = findCspBlockers(bad).map((f) => f.problem);
    expect(problems).toEqual(
      expect.arrayContaining([
        'inline <script> (no src)',
        '<script> from another origin',
        'inline <style> element',
        '<link> to another origin (stylesheet)',
        'inline event handler "onload" on <body>',
        'style attribute on <div>',
        'javascript: URL in href',
        '<img> from another origin',
        '<iframe> element',
      ]),
    );
  });

  it('accepts a page of same-origin module scripts, stylesheets, preloads and data: images', () => {
    const good = `<!doctype html><html><head>
      <script type="module" crossorigin src="/assets/index-a.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/x-b.js">
      <link rel="stylesheet" crossorigin href="/assets/index-c.css">
    </head><body><div id="root"></div><img src="data:image/png;base64,AAAA"></body></html>`;
    expect(findCspBlockers(good)).toEqual([]);
  });

  // The build output exists after `npm run build`. CI runs `npm run check:csp` after the build as
  // well, so a missing dist/ is not a pass there.
  const dist = path.join(root, 'dist');
  it.skipIf(!fs.existsSync(path.join(dist, 'index.html')))(
    'has no inline script or style and no foreign resource in dist/index.html',
    () => {
      const { findings, files } = checkDistCsp(dist);
      expect(files).toBeGreaterThan(0);
      expect(findings).toEqual([]);
      const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
      expect(html).toMatch(/<script type="module"[^>]* src="\/assets\/index-[^"]+\.js"/u);
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/u);
    },
  );
});
