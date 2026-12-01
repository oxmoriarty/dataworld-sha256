/**
 * Real supabase-js client over a stubbed fetch and in-memory storage. Used by the adapter
 * contract tests and the SDK spike. No request ever leaves the process.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const TEST_URL = 'http://localhost:54321';
let counter = 0;

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown> | null;
  readonly hasBearer: boolean;
}

export type Responder = (request: RecordedRequest) => Response | 'network-error';

export function json(status: number, body: unknown): Response {
  if (status === 204) return new Response(null, { status });
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Builds placeholder token strings at run time. They are not JWTs. */
export function fakeToken(label: string): string {
  return ['tok', label, 'x'].join('-');
}

export function sessionPayload(userId: string, over: Record<string, unknown> = {}) {
  return {
    access_token: fakeToken('access-' + userId),
    refresh_token: fakeToken('refresh-' + userId),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: userPayload(userId),
    ...over,
  };
}

export function userPayload(userId: string) {
  return {
    id: userId,
    aud: 'authenticated',
    role: 'authenticated',
    email: `${userId}@example.test`,
    app_metadata: {},
    user_metadata: {},
    created_at: '2025-01-01T00:00:00Z',
  };
}

export function authError(status: number, errorCode: string) {
  return json(status, { code: status, error_code: errorCode, msg: 'backend detail text' });
}

export interface Harness {
  readonly client: SupabaseClient;
  readonly storage: Map<string, string>;
  readonly storageKey: string;
  readonly requests: RecordedRequest[];
  /** Replaces the responder. */
  respond: (responder: Responder) => void;
  /** Owner id of the stored session record, read without touching the SDK. */
  storedUserId: () => string | null;
  close: () => Promise<void>;
}

export interface HarnessOptions {
  readonly responder?: Responder;
  readonly stored?: Record<string, unknown>;
  readonly autoRefreshToken?: boolean;
  readonly detectSessionInUrl?: boolean;
  readonly flowType?: 'implicit' | 'pkce';
  /** Reuse another harness's storage, for a second client over the same browser storage. */
  readonly share?: { readonly storage: Map<string, string>; readonly storageKey: string };
  /** Leave the flow type to the SDK default. */
  readonly defaultFlow?: boolean;
}

export function createHarness(options: HarnessOptions = {}): Harness {
  counter += 1;
  const storageKey = options.share?.storageKey ?? `sb-test-${String(counter)}-auth-token`;
  const storage = options.share?.storage ?? new Map<string, string>();
  if (options.stored) storage.set(storageKey, JSON.stringify(options.stored));
  const requests: RecordedRequest[] = [];
  let responder: Responder = options.responder ?? (() => json(404, {}));

  const stub = (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    const raw = typeof init?.body === 'string' ? init.body : null;
    const request: RecordedRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null,
      hasBearer: (headers.get('authorization') ?? '').startsWith('Bearer '),
    };
    requests.push(request);
    const answer = responder(request);
    return answer === 'network-error'
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(answer);
  };

  const client = createClient(TEST_URL, 'sb_publishable_test_key', {
    auth: {
      storage: {
        getItem: (k) => storage.get(k) ?? null,
        setItem: (k, v) => {
          storage.set(k, v);
        },
        removeItem: (k) => {
          storage.delete(k);
        },
      },
      storageKey,
      persistSession: true,
      autoRefreshToken: options.autoRefreshToken ?? false,
      detectSessionInUrl: options.detectSessionInUrl ?? false,
      ...(options.defaultFlow ? {} : { flowType: options.flowType ?? 'implicit' }),
    },
    global: { fetch: stub },
  });

  return {
    client,
    storage,
    storageKey,
    requests,
    respond(next) {
      responder = next;
    },
    storedUserId() {
      const raw = storage.get(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { user?: { id?: string } };
      return parsed.user?.id ?? null;
    },
    async close() {
      await client.auth.stopAutoRefresh();
    },
  };
}
