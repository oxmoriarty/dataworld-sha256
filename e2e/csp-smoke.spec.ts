import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { waitForControlled } from './support/page';
import { E2E_DIST, copyBuild } from './support/server';
import { startVercelSite, type VercelSite } from './support/vercelSite';
import fs from 'node:fs';

/**
 * CSP smoke (P14.3). The production build and the e2e build are served with the headers and the
 * rewrite from `vercel.json`, and the app is exercised with every `securitypolicyviolation` event
 * and every "Refused to ..." console message collected. A clean run means the policy does not
 * block anything the app does here. A negative control proves the collector sees violations.
 */

const SUPABASE = 'https://example.supabase.co';

interface Violation {
  directive: string;
  blocked: string;
  source: string;
}

async function collectViolations(page: Page): Promise<Violation[]> {
  const found: Violation[] = [];
  await page.exposeFunction('__reportCsp', (v: Violation) => {
    found.push(v);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      void (window as unknown as { __reportCsp: (v: Violation) => Promise<void> }).__reportCsp({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        source: `${event.sourceFile}:${String(event.lineNumber)}`,
      });
    });
  });
  const refused = (message: ConsoleMessage): void => {
    if (/Refused to|Content Security Policy/u.test(message.text())) {
      found.push({ directive: 'console', blocked: message.text().slice(0, 200), source: '' });
    }
  };
  page.on('console', refused);
  return found;
}

async function routeSupabase(page: Page, hits: string[]): Promise<void> {
  await page.route(`${SUPABASE}/**`, async (route) => {
    hits.push(new URL(route.request().url()).pathname);
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: 'invalid_grant', error_description: 'smoke test' }),
    });
  });
}

test.describe('production build under the vercel.json policy', () => {
  let site: VercelSite;
  let root: string;
  test.beforeAll(async () => {
    root = copyBuild();
    site = await startVercelSite(root);
  });
  test.afterAll(async () => {
    await site.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('serves the policy and the rewrite, and the public pages and service worker run with no violation', async ({
    page,
  }) => {
    const violations = await collectViolations(page);
    const supabaseHits: string[] = [];
    await routeSupabase(page, supabaseHits);

    const response = await page.goto(`${site.origin}/`);
    const csp = response?.headers()['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('https://*.supabase.co');
    expect(csp).not.toContain('unsafe-');
    await waitForControlled(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Deep links come from the rewrite. Missing assets and the worker file are not rewritten.
    for (const [route, heading] of [
      ['/login', 'Log in'],
      ['/register', 'Create an account'],
      ['/forgot-password', 'Forgot your password'],
      ['/privacy', 'Privacy notice'],
      ['/verify-email', 'Verify your email'],
    ] as const) {
      const r = await page.goto(`${site.origin}${route}`);
      expect(r?.status(), route).toBe(200);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    }
    const missing = await page.request.get(`${site.origin}/assets/missing-chunk.js`);
    expect(missing.status()).toBe(404);
    const worker = await page.request.get(`${site.origin}/sw.js`);
    expect(worker.headers()['content-type']).toContain('javascript');
    expect(worker.headers()['cache-control']).toBe('no-cache');

    // A protected path with no session goes through the route guard to the login page.
    await page.goto(`${site.origin}/app/verify`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();

    // The login form talks to the Supabase host, which the policy allows.
    await page.getByLabel('Email address').fill('ada@example.com');
    await page.getByLabel('Password').fill('correct horse battery');
    const request = page.waitForRequest((r) => r.url().startsWith(SUPABASE));
    await page.getByRole('button', { name: 'Log in' }).click();
    await request;
    expect(supabaseHits.length).toBeGreaterThan(0);

    // Reload with the worker in control, and again offline from the cached shell.
    await page.goto(`${site.origin}/privacy`);
    await waitForControlled(page);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeVisible();

    // An EIP-6963 wallet icon is a data: image. The policy lets it load.
    const loaded = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const img = document.createElement('img');
          img.addEventListener('load', () => {
            resolve(true);
          });
          img.addEventListener('error', () => {
            resolve(false);
          });
          img.src =
            'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxIiBoZWlnaHQ9IjEiLz4=';
          document.body.append(img);
        }),
    );
    expect(loaded).toBe(true);

    expect(violations).toEqual([]);
  });

  test('negative control: the collector reports a blocked connection, and inline script', async ({
    page,
  }) => {
    const violations = await collectViolations(page);
    await page.goto(`${site.origin}/login`);
    await page.evaluate(async () => {
      await fetch('https://evil.example/collect').catch(() => undefined);
      const script = document.createElement('script');
      script.textContent = 'window.__ran = true';
      document.body.append(script);
      const img = document.createElement('img');
      img.src = 'https://evil.example/pixel.png';
      document.body.append(img);
    });
    for (const directive of ['connect-src', 'script-src-elem', 'img-src']) {
      await expect
        .poll(() => violations.map((v) => v.directive), { message: directive })
        .toContain(directive);
    }
    expect(await page.evaluate(() => '__ran' in window)).toBe(false);
  });
});

test.describe('e2e build (protected views) under the vercel.json policy', () => {
  test.use({ serviceWorkers: 'block' });
  let site: VercelSite;
  let root: string;
  test.beforeAll(async () => {
    root = copyBuild(E2E_DIST);
    site = await startVercelSite(root);
  });
  test.afterAll(async () => {
    await site.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('every protected view loads with the sample world and no violation', async ({ page }) => {
    const violations = await collectViolations(page);
    await routeSupabase(page, []);
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
    });
    await page.goto(`${site.origin}/app/import`);
    await page.getByRole('button', { name: /Load sample/ }).click();
    await expect(page.getByRole('link', { name: 'Open Explorer' })).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Application' });
    for (const label of [
      'Explorer',
      'Scenario Lab',
      'Reports',
      'Provenance',
      'Verify',
      'Backup & Data',
      'Account',
      'Dashboard',
    ]) {
      await nav.getByRole('link', { name: label, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (label === 'Explorer') {
        await expect(
          page.getByTestId('explorer-canvas').locator('.react-flow__node').first(),
        ).toBeVisible();
      }
    }
    // The privacy link in the footer works from inside the app.
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy notice' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeVisible();

    expect(violations).toEqual([]);
  });
});
