/**
 * Test wiring for the cloud repositories: a fake PostgREST backend plus the repositories on top.
 *
 * The shared repository contract suite uses ids such as `world-1`, but every id column in the schema
 * is a `uuid`, and the real database rejects anything else. `aliasIds` wraps a repository set so
 * the suite can run unchanged: it maps each non-UUID id to a fixed UUID on the way in and back on
 * the way out. The cloud repositories and the fake underneath still see only real UUIDs, and the
 * direct tests (`cloudRepositories.test.ts`) use no wrapper at all.
 */
import type { CloudErrorClassification } from '../adapters/cloud/classifyCloudError';
import {
  createCloudFiles,
  createCloudRepositories,
  type CloudFiles,
  type CloudRepositorySet,
} from '../adapters/cloud/cloudRepositories';
import { viemKeccak256 } from '../adapters/chain/keccak';
import type { RepositorySet } from '../services/repositories';
import { createCloudBackend } from '../adapters/cloud/cloudBackend';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import { createFakeStorage, type FakeStorage } from './fakeStorage';
import { createFakeSupabase, type FakeSupabase, type FakeSupabaseOptions } from './fakeSupabase';

export const TEST_USER = '11111111-1111-4111-8111-111111111111';
export const OTHER_USER = '22222222-2222-4222-8222-222222222222';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const aliasOf = new Map<string, string>();
const original = new Map<string, string>();

/** A fixed UUID for a test id such as `world-1`. A real UUID maps to itself. */
export function uuidFor(id: string): string {
  if (UUID.test(id)) return id;
  const known = aliasOf.get(id);
  if (known !== undefined) return known;
  let a = 0xcbf29ce484222325n;
  let b = 0x84222325cbf29ce4n;
  for (const ch of id) {
    const c = BigInt(ch.codePointAt(0) ?? 0);
    a = ((a ^ c) * 0x100000001b3n) & 0xffffffffffffffffn;
    b = ((b ^ (c + 31n)) * 0x1000193n) & 0xffffffffffffffffn;
  }
  const h = (a.toString(16).padStart(16, '0') + b.toString(16).padStart(16, '0')).slice(0, 32);
  const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  aliasOf.set(id, uuid);
  original.set(uuid, id);
  return uuid;
}

const ID_FIELDS = new Set(['id', 'worldId', 'scenarioId', 'scenarioResultId']);
/** Subtrees that hold user data (entity keys, attribute maps), never ids. */
const DATA_FIELDS = new Set([
  'entities',
  'relationships',
  'positions',
  'attributes',
  'changes',
  'result',
  'report',
]);

function walk(value: unknown, map: (s: string) => string): unknown {
  if (Array.isArray(value)) return (value as unknown[]).map((v) => walk(v, map));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (DATA_FIELDS.has(k)) out[k] = v;
      else if (ID_FIELDS.has(k) && typeof v === 'string') out[k] = map(v);
      else out[k] = walk(v, map);
    }
    return out;
  }
  return value;
}

const toBackend = (s: string): string => uuidFor(s);
const fromBackend = (s: string): string => original.get(s) ?? s;

function aliasObject<T extends object>(inner: T): T {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(inner)) {
    out[name] = async (...args: unknown[]) => {
      const mapped = args.map((a) => (typeof a === 'string' ? toBackend(a) : walk(a, toBackend)));
      const result = await (fn as (...a: unknown[]) => Promise<unknown>).apply(inner, mapped);
      return walk(result, fromBackend);
    };
  }
  return out as T;
}

/** The suite's readable ids (`world-1`) on top of a set that needs real UUIDs. */
export function aliasIds(set: RepositorySet): RepositorySet {
  return {
    worlds: aliasObject(set.worlds),
    scenarios: aliasObject(set.scenarios),
    results: aliasObject(set.results),
    reports: aliasObject(set.reports),
    layouts: aliasObject(set.layouts),
    provenance: aliasObject(set.provenance),
  };
}

export interface FakeCloudOptions {
  readonly fake?: FakeSupabaseOptions;
  /** Share one backend between sets (two users on one project). */
  readonly backend?: FakeSupabase;
  readonly userId?: string;
  readonly onCloudError?: (c: CloudErrorClassification) => void;
}

export function createFakeCloud(options: FakeCloudOptions = {}): {
  readonly repos: CloudRepositorySet;
  readonly backend: FakeSupabase;
} {
  const backend = options.backend ?? createFakeSupabase(options.fake);
  const userId = options.userId ?? TEST_USER;
  const repos = createCloudRepositories({
    client: backend.client(userId),
    userId,
    keccak256: viemKeccak256,
    ...(options.onCloudError ? { onCloudError: options.onCloudError } : {}),
  });
  return { repos, backend };
}

export interface FakeCloudFilesOptions {
  readonly backend?: FakeSupabase;
  /** Share one Storage between users (two users on one project). */
  readonly storage?: FakeStorage;
  readonly userId?: string;
  readonly now?: () => number;
  readonly onCloudError?: (c: CloudErrorClassification) => void;
  /** Deterministic ids for new files. */
  readonly newId?: () => string;
  /** Replaces Web Crypto, for environments without `crypto.subtle` on Blobs. */
  readonly sha256?: (data: Blob) => Promise<string>;
}

/** Repositories and file services of one user on a shared fake project (tables and Storage). */
export function createFakeCloudWithFiles(options: FakeCloudFilesOptions = {}): {
  readonly repos: CloudRepositorySet;
  readonly files: CloudFiles;
  readonly backend: FakeSupabase;
  readonly storage: FakeStorage;
  readonly userId: string;
} {
  const now = options.now;
  const backend = options.backend ?? createFakeSupabase(now ? { now } : {});
  const storage = options.storage ?? createFakeStorage(backend, now ? { now } : {});
  const userId = options.userId ?? TEST_USER;
  const { repos } = createFakeCloud({
    backend,
    userId,
    ...(options.onCloudError ? { onCloudError: options.onCloudError } : {}),
  });
  const files = createCloudFiles({
    client: backend.client(userId),
    storage: storage.storage(userId),
    userId,
    ...(options.onCloudError ? { onCloudError: options.onCloudError } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
    ...(options.sha256 ? { sha256: options.sha256 } : {}),
  });
  return { repos, files, backend, storage, userId };
}

export interface FakeCloudBackendOptions {
  readonly now?: () => number;
  readonly onCloudError?: (c: CloudErrorClassification) => void;
  readonly sha256?: (data: Blob) => Promise<string>;
  readonly backend?: FakeSupabase;
  readonly storage?: FakeStorage;
}

/**
 * A `CloudBackend` over the fake project, for tests of the app wiring. The real backend uses one
 * SDK client that carries the session; the fake needs one client per user, so `forUser` builds it.
 */
export function createFakeCloudBackend(options: FakeCloudBackendOptions = {}): {
  readonly cloud: CloudBackend;
  readonly backend: FakeSupabase;
  readonly storage: FakeStorage;
} {
  const now = options.now;
  const backend = options.backend ?? createFakeSupabase(now ? { now } : {});
  const storage = options.storage ?? createFakeStorage(backend, now ? { now } : {});
  const cloud: CloudBackend = {
    forUser: (userId, session) =>
      createCloudBackend({
        client: backend.client(userId),
        storage: storage.storage(userId),
        keccak256: viemKeccak256,
        ...(options.onCloudError ? { onCloudError: options.onCloudError } : {}),
        ...(options.sha256 ? { sha256: options.sha256 } : {}),
      }).forUser(userId, session),
  };
  return { cloud, backend, storage };
}
