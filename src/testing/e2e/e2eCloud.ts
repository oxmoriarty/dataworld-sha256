/**
 * E2e-only cloud backend: the in-repo fake Supabase project behind the real cloud repositories, so
 * the e2e build saves worlds the way a real build does (write-through, no device copy) without a
 * network. Like the auth double it exists only in `vite build --mode e2e`. The rows are kept in
 * `sessionStorage` when the page is hidden or unloaded, so a reload of the tab sees the same project
 * (as a real project would). Another tab starts an empty project. Stored files (Storage objects)
 * are not kept across a reload.
 */
import { viemKeccak256 } from '../../adapters/chain/keccak';
import { createCloudBackend } from '../../adapters/cloud/cloudBackend';
import type { CloudBackend } from '../../services/cloud/CloudBackend';
import { uuidFor } from '../fakeCloud';
import { createFakeStorage } from '../fakeStorage';
import type { CloudClient } from '../../adapters/cloud/cloudClient';
import {
  NETWORK_FAILURE,
  createFakeSupabase,
  type FailureSpec,
  type FakeCall,
} from '../fakeSupabase';

export const E2E_CLOUD_HOOK_NAME = '__DW_E2E_CLOUD__';

const STATE_KEY = '__dw_e2e_cloud_state__';

function readSaved(target: Window): string | null {
  try {
    return target.sessionStorage.getItem(STATE_KEY);
  } catch {
    return null;
  }
}

export interface E2eCloudHook {
  /** Makes the next matching requests fail, as a down or full project would. */
  failNext: (spec: FailureSpec) => void;
  /** The stored rows of a table, for every user. */
  rows: (table: string) => readonly Record<string, unknown>[];
  calls: () => readonly FakeCall[];
}

/**
 * A query that fails the way a request does when the browser has no network: any chain of calls
 * ends in a thenable that answers with the network failure. A real offline browser cannot reach
 * Supabase, but the in-page fake can, so the e2e build refuses calls while `navigator.onLine` is
 * false (Playwright's `setOffline`). Without this the fake would accept saves "offline".
 */
function offlineQuery(): unknown {
  const response = { data: null, error: NETWORK_FAILURE, status: 0, count: null };
  const query: unknown = new Proxy(() => undefined, {
    get: (_target, prop) =>
      prop === 'then'
        ? (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            Promise.resolve(response).then(resolve, reject)
        : () => query,
  });
  return query;
}

function whenOnline(client: CloudClient): CloudClient {
  return {
    from: (table) => (navigator.onLine ? client.from(table) : (offlineQuery() as never)),
  };
}

/**
 * The fake project is shared by every user of the page. The e2e auth double hands out ids such as
 * `e2e-user`; the schema needs UUIDs, so each id is mapped to a fixed UUID on the way in.
 */
export function installE2eCloud(target: Window): CloudBackend {
  const saved = readSaved(target);
  const backend = createFakeSupabase(saved === null ? {} : { restore: saved });
  const storage = createFakeStorage(backend);
  const hook: E2eCloudHook = {
    failNext: (spec) => {
      backend.failNext(spec);
    },
    rows: (table) => backend.rows(table),
    calls: () => backend.calls,
  };
  const save = (): void => {
    try {
      target.sessionStorage.setItem(STATE_KEY, backend.exportState());
    } catch {
      // Storage full or blocked: the next load starts an empty project.
    }
  };
  target.addEventListener('pagehide', save);
  target.document.addEventListener('visibilitychange', () => {
    if (target.document.visibilityState === 'hidden') save();
  });
  Object.defineProperty(target, E2E_CLOUD_HOOK_NAME, { value: hook, configurable: true });
  return {
    forUser: (userId, session) => {
      const id = uuidFor(userId);
      return createCloudBackend({
        client: whenOnline(backend.client(id)),
        storage: storage.storage(id),
        keccak256: viemKeccak256,
        isOnline: () => navigator.onLine,
      }).forUser(id, session);
    },
  };
}
