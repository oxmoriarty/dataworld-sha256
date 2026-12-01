import { expect, type Page } from '@playwright/test';
import { SESSION_ACK_MESSAGE, SESSION_MESSAGE } from '../../src/sw/messages';

/** Waits until the page is controlled by an activated worker. */
export async function waitForControlled(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.ready;
      return reg.active?.state === 'activated' && navigator.serviceWorker.controller !== null;
    },
    undefined,
    { timeout: 15_000 },
  );
}

/** Test double for a signed-in window: sends the same message the app sends and awaits the ack. */
export async function announceSession(page: Page, authenticated: boolean): Promise<void> {
  await page.evaluate(
    ([type, ack, flag]) =>
      new Promise<void>((resolve) => {
        const onMessage = (event: MessageEvent<{ type?: string }>) => {
          if (event.data.type === ack) {
            navigator.serviceWorker.removeEventListener('message', onMessage);
            resolve();
          }
        };
        navigator.serviceWorker.addEventListener('message', onMessage);
        navigator.serviceWorker.controller?.postMessage({ type, authenticated: flag });
      }),
    [SESSION_MESSAGE, SESSION_ACK_MESSAGE, authenticated] as const,
  );
}

export interface CacheEntry {
  cache: string;
  url: string;
  contentType: string;
}

/** Every entry of every Cache Storage cache, as seen from the page. */
export async function listCaches(page: Page): Promise<CacheEntry[]> {
  return page.evaluate(async () => {
    const out: { cache: string; url: string; contentType: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        out.push({
          cache: name,
          url: new URL(request.url).pathname + new URL(request.url).search,
          contentType: response?.headers.get('content-type') ?? '',
        });
      }
    }
    return out;
  });
}

export async function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(() => caches.keys());
}

export async function gotoAndWaitForShell(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await waitForControlled(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

export function assetUrl(files: string[], prefix: string): string {
  const file = files.find((f) => f.startsWith(`${prefix}-`) && f.endsWith('.js'));
  if (!file) throw new Error(`no chunk for ${prefix}`);
  return `/assets/${file}`;
}
