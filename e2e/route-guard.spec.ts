import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  E2E_DIST,
  copyBuild,
  protectedChunkPrefixes,
  startSite,
  type TestSite,
} from './support/server';

/**
 * Route guard specs (P15.4). They run against the e2e build, where a FakeAuthService replaces
 * Supabase and `window.__DW_E2E_AUTH__` drives the session. The production build has neither.
 */
test.use({ serviceWorkers: 'block' });

const PROTECTED_PATHS = [
  '/app',
  '/app/explorer',
  '/app/import',
  '/app/scenarios',
  '/app/reports',
  '/app/provenance',
  '/app/verify',
  '/app/backup',
  '/app/account',
];

type State =
  | 'initializing'
  | 'unauthenticated'
  | 'authenticated'
  | 'authenticated-offline'
  | 'expired'
  | 'recovery';

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

declare global {
  interface Window {
    __DW_E2E_INIT__?: { state: string };
    __DW_E2E_AUTH__: {
      release: () => void;
      login: () => Promise<void>;
      logout: () => Promise<void>;
      expire: () => Promise<void>;
      recovery: () => void;
      status: () => string;
      openDb: (name: string) => Promise<'opened' | 'refused'>;
    };
    __sawAppUi?: boolean;
    __idbCalls?: string[];
  }
}

/** Starts every page load in `state`, and records whether application UI ever appeared. */
async function start(page: Page, state: State): Promise<void> {
  await page.addInitScript((initial) => {
    window.__DW_E2E_INIT__ = { state: initial };
    window.__sawAppUi = false;
    const watch = (): void => {
      const check = (): void => {
        if (
          document.querySelector('nav[aria-label="Application"]') ||
          document.body.textContent.includes('Sync: not connected')
        ) {
          window.__sawAppUi = true;
        }
      };
      new MutationObserver(check).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    };
    watch();
  }, state);
}

const appNav = (page: Page) => page.getByRole('navigation', { name: 'Application' });

function protectedChunkRequests(): string[] {
  const prefixes = protectedChunkPrefixes().map((p) => `/assets/${p}-`);
  return site.requests.map((r) => r.path).filter((p) => prefixes.some((x) => p.startsWith(x)));
}

function pathOf(page: Page): string {
  const url = new URL(page.url());
  return url.pathname + url.search;
}

test.describe('anonymous visitors', () => {
  for (const route of PROTECTED_PATHS) {
    test(`${route} redirects to login and shows no application UI`, async ({ page }) => {
      await start(page, 'unauthenticated');
      await page.goto(site.origin + route);
      await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
      expect(pathOf(page)).toBe(`/login?next=${encodeURIComponent(route)}`);
      await expect(appNav(page)).toHaveCount(0);
      await expect(page.getByText('Sync: not connected')).toHaveCount(0);
      expect(await page.evaluate(() => window.__sawAppUi)).toBe(false);
      expect(protectedChunkRequests()).toEqual([]);

      // A reload on the login URL stays on login.
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
      expect(await page.evaluate(() => window.__sawAppUi)).toBe(false);
      expect(protectedChunkRequests()).toEqual([]);
    });
  }

  test('keeps the query string in next and ignores the hash', async ({ page }) => {
    await start(page, 'unauthenticated');
    await page.goto(`${site.origin}/app/explorer?world=1#x`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    expect(pathOf(page)).toBe(`/login?next=${encodeURIComponent('/app/explorer?world=1')}`);
  });

  test('public pages stay public', async ({ page }) => {
    await start(page, 'unauthenticated');
    for (const [route, heading] of [
      ['/', 'Data World'],
      ['/privacy', 'Privacy notice'],
      ['/login', 'Log in'],
      ['/register', 'Create an account'],
      ['/forgot-password', 'Forgot your password'],
    ] as const) {
      await page.goto(site.origin + route);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      expect(pathOf(page)).toBe(route);
    }
    expect(protectedChunkRequests()).toEqual([]);
  });
});

test.describe('the six session states on /app', () => {
  test('initializing waits without showing or loading anything protected', async ({ page }) => {
    await start(page, 'initializing');
    await page.goto(`${site.origin}/app/explorer`);
    await expect(page.getByRole('status')).toHaveText('Checking your session');
    expect(pathOf(page)).toBe('/app/explorer');
    await expect(appNav(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(protectedChunkRequests()).toEqual([]);
    expect(await page.evaluate(() => window.__sawAppUi)).toBe(false);

    await page.evaluate(() => {
      window.__DW_E2E_AUTH__.release();
    });
    await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeVisible();
    await expect(appNav(page)).toBeVisible();
  });

  test('unauthenticated goes to login', async ({ page }) => {
    await start(page, 'unauthenticated');
    await page.goto(`${site.origin}/app`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    expect(pathOf(page)).toBe('/login?next=%2Fapp');
  });

  for (const state of ['authenticated', 'authenticated-offline'] as const) {
    test(`${state} reaches the app, and a reload stays`, async ({ page }) => {
      await start(page, state);
      await page.goto(`${site.origin}/app`);
      await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
      await expect(appNav(page)).toBeVisible();
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
      expect(pathOf(page)).toBe('/app');
      await page.goto(`${site.origin}/app/account`);
      await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
    });
  }

  test('expired gets no access and goes to login with the expired reason', async ({ page }) => {
    await start(page, 'expired');
    await page.goto(`${site.origin}/app/reports`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    expect(pathOf(page)).toBe(`/login?reason=expired&next=${encodeURIComponent('/app/reports')}`);
    await expect(appNav(page)).toHaveCount(0);
    expect(protectedChunkRequests()).toEqual([]);
  });

  test('recovery goes to the reset page and never to the workspace', async ({ page }) => {
    await start(page, 'recovery');
    await page.goto(`${site.origin}/app`);
    await expect(page).toHaveURL(`${site.origin}/reset-password`);
    await expect(appNav(page)).toHaveCount(0);
    expect(protectedChunkRequests()).toEqual([]);
  });
});

test.describe('signed-in visitors on public auth pages', () => {
  for (const route of ['/login', '/register', '/forgot-password', '/verify-email']) {
    test(`${route} redirects to /app, or to a safe next`, async ({ page }) => {
      await start(page, 'authenticated');
      await page.goto(site.origin + route);
      await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
      expect(pathOf(page)).toBe('/app');

      await page.goto(`${site.origin}${route}?next=${encodeURIComponent('/app/explorer?x=1')}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeVisible();
      expect(pathOf(page)).toBe('/app/explorer?x=1');
    });
  }

  test('/privacy and / remain public', async ({ page }) => {
    await start(page, 'authenticated');
    await page.goto(`${site.origin}/privacy`);
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeVisible();
    await page.goto(`${site.origin}/`);
    await expect(page.getByRole('heading', { level: 1, name: 'Data World' })).toBeVisible();
  });

  test('/reset-password without a session explains a dead link and shows no form', async ({
    page,
  }) => {
    await start(page, 'unauthenticated');
    await page.goto(`${site.origin}/reset-password#error=access_denied&error_code=otp_expired`);
    await expect(
      page.getByRole('heading', { level: 2, name: 'This link is no longer valid' }),
    ).toBeVisible();
    await expect(page.getByLabel('New password')).toHaveCount(0);
    expect(pathOf(page)).toBe('/reset-password');
  });
});

test.describe('unsafe next values', () => {
  const unsafe = [
    'https://evil.example',
    '//evil',
    '/\\evil',
    '%2F%2Fevil',
    '%252F%252Fevil',
    '/app/../login',
    '/%5Cevil',
    '/app%0d%0aX',
  ];
  for (const next of unsafe) {
    test(`next=${next} never leaves the app`, async ({ page }) => {
      await start(page, 'authenticated');
      await page.goto(`${site.origin}/login?next=${next}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
      expect(new URL(page.url()).origin).toBe(site.origin);
      expect(pathOf(page)).toBe('/app');
    });
  }

  test('a hostile next on the login page is never followed after sign-in', async ({ page }) => {
    await start(page, 'unauthenticated');
    await page.goto(`${site.origin}/login?next=https://evil.example`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    await page.evaluate(() => window.__DW_E2E_AUTH__.login());
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    expect(new URL(page.url()).origin).toBe(site.origin);
    expect(pathOf(page)).toBe('/app');
  });
});

test.describe('session changes while the page is open', () => {
  test('a safe next is honoured after sign-in', async ({ page }) => {
    await start(page, 'unauthenticated');
    await page.goto(`${site.origin}/app/explorer`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    await page.evaluate(() => window.__DW_E2E_AUTH__.login());
    await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeVisible();
    expect(pathOf(page)).toBe('/app/explorer');
  });

  test('signing out on a protected page leaves it', async ({ page }) => {
    await start(page, 'authenticated');
    await page.goto(`${site.origin}/app/backup`);
    await expect(page.getByRole('heading', { level: 1, name: 'Backup & Data' })).toBeVisible();
    await page.evaluate(() => window.__DW_E2E_AUTH__.logout());
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    await expect(appNav(page)).toHaveCount(0);
    expect(pathOf(page)).toBe(`/login?next=${encodeURIComponent('/app/backup')}`);
  });

  test('an expired session on a protected page leaves it', async ({ page }) => {
    await start(page, 'authenticated');
    await page.goto(`${site.origin}/app`);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await page.evaluate(() => window.__DW_E2E_AUTH__.expire());
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    expect(pathOf(page)).toBe(`/login?reason=expired&next=${encodeURIComponent('/app')}`);
    await expect(appNav(page)).toHaveCount(0);
  });

  test('a recovery link on a protected page moves to the reset page', async ({ page }) => {
    await start(page, 'authenticated');
    await page.goto(`${site.origin}/app`);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await page.evaluate(() => {
      window.__DW_E2E_AUTH__.recovery();
    });
    await expect(page).toHaveURL(`${site.origin}/reset-password`);
    await expect(appNav(page)).toHaveCount(0);
  });
});

test.describe('IndexedDB is untouched before a session', () => {
  /** Wraps open and databases before any page script runs and records every call. */
  async function spyOnIndexedDb(page: Page): Promise<void> {
    await page.addInitScript(() => {
      window.__idbCalls = [];
      const factory = indexedDB;
      const open = factory.open.bind(factory);
      const databases = factory.databases.bind(factory);
      factory.open = (name: string, version?: number) => {
        window.__idbCalls?.push(`open:${name}`);
        return open(name, version);
      };
      factory.databases = () => {
        window.__idbCalls?.push('databases');
        return databases();
      };
    });
  }

  /** Calls that open or create a database. Listing names (`databases`) opens nothing. */
  const opens = async (page: Page) =>
    ((await page.evaluate(() => window.__idbCalls)) ?? []).filter((c) => c.startsWith('open:'));

  test('no database is opened, created or listed by any route without a session', async ({
    page,
  }) => {
    await spyOnIndexedDb(page);
    await start(page, 'unauthenticated');
    for (const route of [...PROTECTED_PATHS, '/', '/login', '/register', '/privacy']) {
      await page.goto(site.origin + route);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    expect(await page.evaluate(() => window.__idbCalls)).toEqual([]);

    // The guarded opener refuses too, and the browser holds no database for this origin.
    expect(await page.evaluate(() => window.__DW_E2E_AUTH__.openDb('dw-test'))).toBe('refused');
    expect(await page.evaluate(() => window.__idbCalls)).toEqual([]);
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  });

  test('an authenticated session may open a database through the guarded opener', async ({
    page,
  }) => {
    await spyOnIndexedDb(page);
    await start(page, 'authenticated');
    await page.goto(`${site.origin}/app`);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    // The signed-in app looks for the user's existing drafts by name only: nothing is opened.
    expect(await opens(page)).toEqual([]);
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(await page.evaluate(() => window.__DW_E2E_AUTH__.openDb('dw-test'))).toBe('opened');
    expect(await opens(page)).toEqual(['open:dw-test']);
  });

  test('the opener is refused again after sign-out', async ({ page }) => {
    await spyOnIndexedDb(page);
    await start(page, 'authenticated');
    await page.goto(`${site.origin}/app`);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await page.evaluate(() => window.__DW_E2E_AUTH__.logout());
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    expect(await page.evaluate(() => window.__DW_E2E_AUTH__.openDb('dw-test'))).toBe('refused');
    expect(await opens(page)).toEqual([]);
  });
});

test.describe('production build', () => {
  test('has no session hook and starts signed out without Supabase configuration', async ({
    page,
  }) => {
    const prod = await startSite();
    try {
      await page.goto(`${prod.origin}/app/explorer`);
      await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
      expect(await page.evaluate(() => '__DW_E2E_AUTH__' in window)).toBe(false);
      expect(await page.evaluate(() => '__DW_E2E_INIT__' in window)).toBe(false);
      await expect(appNav(page)).toHaveCount(0);
      for (const file of fs.readdirSync(path.join(prod.root, 'assets'))) {
        if (!file.endsWith('.js')) continue;
        const text = fs.readFileSync(path.join(prod.root, 'assets', file), 'utf8');
        expect(text).not.toContain('__DW_E2E_AUTH__');
        expect(text).not.toContain('FakeAuthService');
      }
    } finally {
      await prod.close();
    }
  });
});
