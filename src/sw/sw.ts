/**
 * Hand-written service worker logic on top of vite-plugin-pwa's injectManifest strategy
 * (design 5.7, R-16.1). The plugin injects the public-shell precache list; every caching
 * decision is made by the pure rules in `policy.ts`.
 *
 * What it does: precaches the public shell, answers navigations from the cached shell when the
 * network is unavailable, and cache-first serves lazy protected bundles and sample CSVs that an
 * authenticated window has requested. What it never does: cache API, auth, RPC, Supabase or
 * any cross-origin traffic, cache HTML navigation responses, force an update, or sync in the
 * background.
 */
import {
  buildIdFor,
  isCacheableRuntimeResponse,
  isNeverCachedUrl,
  obsoleteCacheNames,
  runtimeAssetKind,
  runtimeCacheName,
  shellCacheName,
  type PrecacheEntry,
} from './policy';
import {
  REQUEST_SESSION_MESSAGE,
  SESSION_ACK_MESSAGE,
  SKIP_WAITING_MESSAGE,
  isMessageOfType,
  isSessionMessage,
} from './messages';

interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  readonly clientId: string;
  respondWith(response: Promise<Response> | Response): void;
}
interface MessageEventLike extends ExtendableEventLike {
  readonly data: unknown;
  readonly source: { readonly id?: string; postMessage?(message: unknown): void } | null;
}
interface WorkerScope {
  readonly __WB_MANIFEST: readonly PrecacheEntry[];
  readonly location: Location;
  readonly registration: { readonly scope: string };
  readonly clients: {
    claim(): Promise<void>;
    get(id: string): Promise<{ postMessage(message: unknown): void } | undefined>;
    matchAll(options: { type: 'window' }): Promise<readonly { postMessage(m: unknown): void }[]>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (e: FetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (e: MessageEventLike) => void): void;
}

declare const self: WorkerScope;

const manifest: readonly PrecacheEntry[] = self.__WB_MANIFEST;
const BUILD_ID = buildIdFor(manifest);
const SHELL_CACHE = shellCacheName(BUILD_ID);
const RUNTIME_CACHE = runtimeCacheName(BUILD_ID);

const scopeUrl = new URL(self.registration.scope);
const OWN_ORIGIN = self.location.origin;
const SHELL_DOCUMENT = new URL('index.html', scopeUrl).href;

function precacheKey(entry: PrecacheEntry): string {
  return new URL(entry.url, scopeUrl).href;
}
const precachedKeys = new Set(manifest.map(precacheKey));

/**
 * Window clients that announced an authenticated session. Held in memory only, so a restarted
 * worker starts empty and fails closed until the page announces again.
 */
const authenticatedClients = new Set<string>();

async function precacheShell(): Promise<void> {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(
    manifest.map(async (entry) => {
      const key = precacheKey(entry);
      const response = await fetch(new Request(key, { cache: 'reload' }));
      if (!response.ok) throw new Error(`Precache failed for ${key}: ${String(response.status)}`);
      await cache.put(key, response);
    }),
  );
}

async function deleteObsoleteCaches(): Promise<void> {
  const names = await caches.keys();
  await Promise.all(obsoleteCacheNames(names, BUILD_ID).map((name) => caches.delete(name)));
}

async function requestSessionFrom(clientId: string): Promise<void> {
  const client = await self.clients.get(clientId);
  client?.postMessage({ type: REQUEST_SESSION_MESSAGE });
}

async function broadcastSessionRequest(): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window' });
  for (const client of windows) client.postMessage({ type: REQUEST_SESSION_MESSAGE });
}

async function handleNavigation(request: Request): Promise<Response> {
  try {
    return await fetch(request);
  } catch {
    // Only the public shell is ever served from cache. The app then runs its own route guard.
    const cached = await (await caches.open(SHELL_CACHE)).match(SHELL_DOCUMENT);
    return (
      cached ??
      new Response('Data World is offline and the page is not available.', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    );
  }
}

async function handlePrecached(request: Request): Promise<Response> {
  const cached = await (await caches.open(SHELL_CACHE)).match(request.url);
  if (cached) return cached;
  return fetch(request).catch(unavailable);
}

function unavailable(): Response {
  return new Response('Resource unavailable offline.', {
    status: 504,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

async function handleRuntime(
  event: FetchEventLike,
  kind: NonNullable<ReturnType<typeof runtimeAssetKind>>,
): Promise<Response> {
  const { request, clientId } = event;
  const authenticated = clientId !== '' && authenticatedClients.has(clientId);
  if (!authenticated) {
    // Unknown or unauthenticated window: ask it to announce, but serve and store nothing.
    if (clientId !== '') event.waitUntil(requestSessionFrom(clientId));
    return fetch(request).catch(unavailable);
  }

  try {
    const hit = await (await caches.open(RUNTIME_CACHE)).match(request.url);
    if (hit) return hit;
  } catch {
    // A cache read failure falls through to the network.
  }
  let response: Response;
  try {
    response = await fetch(request);
  } catch {
    return unavailable();
  }
  if (isCacheableRuntimeResponse(response, kind)) {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(RUNTIME_CACHE)
        .then((cache) => cache.put(request.url, copy))
        .catch(() => undefined),
    );
  }
  return response;
}

self.addEventListener('install', (event) => {
  // No skipWaiting here: a new version waits until the user chooses to update.
  event.waitUntil(precacheShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    deleteObsoleteCaches()
      .then(() => self.clients.claim())
      .then(broadcastSessionRequest),
  );
});

self.addEventListener('message', (event) => {
  if (isMessageOfType(event.data, SKIP_WAITING_MESSAGE)) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  const clientId = event.source?.id;
  if (clientId !== undefined && isSessionMessage(event.data)) {
    if (event.data.authenticated) authenticatedClients.add(clientId);
    else authenticatedClients.delete(clientId);
    event.source?.postMessage?.({
      type: SESSION_ACK_MESSAGE,
      authenticated: event.data.authenticated,
    });
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (isNeverCachedUrl(url, OWN_ORIGIN)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (precachedKeys.has(url.href)) {
    event.respondWith(handlePrecached(request));
    return;
  }
  const kind = runtimeAssetKind(url, OWN_ORIGIN, scopeUrl.pathname);
  if (kind !== null) event.respondWith(handleRuntime(event, kind));
});
