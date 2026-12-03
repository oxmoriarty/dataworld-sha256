/**
 * Offline tests for the owner-run harness. They use fakes only: no Supabase project is contacted
 * and no real key is used. Placeholder values are built at run time.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { allCases, MANUAL_CASES } from './cases.ts';
import { isDenial, noRows, rejected, type Res } from './assert.ts';
import { CLEANUP_FLAG, CONFIRM_FLAG, decide, ENV, projectRefFromUrl } from './config.ts';
import { EMPTY_SEED, runHarness, type HarnessDeps } from './harness.ts';
import { Cleaner, newRecord, Recorder, UnrecordedError } from './record.ts';
import { positiveControl } from './cases-tables.ts';
import { TABLES, type Gen } from './tables.ts';
import type { AccessCase, AdminPort, Client, RunRecord } from './types.ts';

const REF = 'abcdefghijklmnop';
const URL_OK = `https://${REF}.supabase.co`;
const goodEnv = (): Record<string, string> => ({
  [ENV.url]: URL_OK,
  [ENV.publishableKey]: ['placeholder', 'publishable'].join('-'),
  [ENV.secretKey]: ['placeholder', 'secret'].join('-'),
  [ENV.emailDomain]: 'example.test',
  [ENV.confirmRef]: REF,
});

interface Fakes {
  deps: HarnessDeps;
  lines: string[];
  writes: RunRecord[];
  events: string[];
  createClient: ReturnType<typeof vi.fn>;
  createAdmin: ReturnType<typeof vi.fn>;
  admin: AdminPort;
}

function fakeClient(userId: string): Client {
  return {
    auth: {
      signInWithPassword: () => Promise.resolve({ data: { user: { id: userId } }, error: null }),
    },
  } as unknown as Client;
}

function makeFakes(cases: AccessCase[]): Fakes {
  const lines: string[] = [];
  const writes: RunRecord[] = [];
  const events: string[] = [];
  let n = 0;
  const admin: AdminPort = {
    createUser: (email) => {
      events.push(`create:${email}`);
      n += 1;
      return Promise.resolve(`00000000-0000-4000-8000-00000000000${String(n)}`);
    },
    deleteUser: (id) => {
      events.push(`delete:${id}`);
      return Promise.resolve();
    },
    removeObjects: (bucket, paths) => {
      events.push(`remove:${bucket}:${paths.join(',')}`);
      return Promise.resolve();
    },
  };
  const createClient = vi.fn(() => fakeClient('x'));
  const createAdmin = vi.fn(() => admin);
  const deps: HarnessDeps = {
    cases,
    manual: MANUAL_CASES,
    store: {
      write: (r) => {
        // Snapshot so later mutation does not rewrite history.
        writes.push(structuredClone(r));
        events.push(`write:${String(r.users.length)}`);
      },
      read: () => (writes.length > 0 ? structuredClone(writes[writes.length - 1] ?? null) : null),
    },
    createPublishableClient: createClient,
    createAdmin,
    seed: () => Promise.resolve(EMPTY_SEED),
    newRunId: () => 'run123abc',
    now: () => new Date('2026-01-01T00:00:00Z'),
    log: (l) => lines.push(l),
  };
  return { deps, lines, writes, events, createClient, createAdmin, admin };
}

const okCase: AccessCase = {
  id: 'test.ok',
  area: 'worlds',
  description: 'ok',
  requirements: [],
  run: () => Promise.resolve(),
};

describe('confirmation gate', () => {
  it('refuses a live run without the confirmation flag and makes no client or admin call', async () => {
    const f = makeFakes([okCase]);
    const code = await runHarness([], goodEnv(), f.deps);
    expect(code).toBe(0);
    expect(f.lines.join('\n')).toContain('Live run refused');
    expect(f.createClient).not.toHaveBeenCalled();
    expect(f.createAdmin).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it('refuses with the flag but without the project reference variable', async () => {
    const f = makeFakes([okCase]);
    const env = goodEnv();
    env[ENV.confirmRef] = '';
    const code = await runHarness([CONFIRM_FLAG], env, f.deps);
    expect(code).toBe(2);
    expect(f.lines.join('\n')).toContain(ENV.confirmRef);
    expect(f.createClient).not.toHaveBeenCalled();
    expect(f.createAdmin).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it('refuses when the project reference does not match the URL', async () => {
    const f = makeFakes([okCase]);
    const env = { ...goodEnv(), [ENV.confirmRef]: 'zzzzzzzzzzzzzzzz' };
    expect(await runHarness([CONFIRM_FLAG], env, f.deps)).toBe(2);
    expect(f.createClient).not.toHaveBeenCalled();
    expect(f.createAdmin).not.toHaveBeenCalled();
  });

  it('refuses a URL that is not a supabase.co project URL', () => {
    const env = { ...goodEnv(), [ENV.url]: 'https://example.com' };
    expect(decide([CONFIRM_FLAG], env).mode).toBe('refuse');
    expect(projectRefFromUrl('http://abcdefghijklmnop.supabase.co')).toBeNull();
    expect(projectRefFromUrl(URL_OK)).toBe(REF);
  });

  it('refuses an unknown argument', () => {
    expect(decide(['--wipe'], goodEnv()).mode).toBe('refuse');
  });

  it('--dry-run wins even when the flag and environment are complete', async () => {
    const f = makeFakes([okCase]);
    expect(await runHarness([CONFIRM_FLAG, '--dry-run'], goodEnv(), f.deps)).toBe(0);
    expect(f.createClient).not.toHaveBeenCalled();
    expect(f.createAdmin).not.toHaveBeenCalled();
  });

  it('refuses swapped or identical keys without printing them', async () => {
    const f = makeFakes([okCase]);
    const env = goodEnv();
    const pub = env[ENV.publishableKey] ?? '';
    const sec = env[ENV.secretKey] ?? '';
    const jwt = (role: string): string =>
      ['e30', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'sig'].join('.');
    const swapped: Record<string, string>[] = [
      { ...env, [ENV.publishableKey]: sec, [ENV.secretKey]: sec },
      { ...env, [ENV.publishableKey]: 'sb_secret_' + 'x'.repeat(10) },
      { ...env, [ENV.secretKey]: 'sb_publishable_' + 'x'.repeat(10) },
      { ...env, [ENV.publishableKey]: jwt('service_role') },
      { ...env, [ENV.secretKey]: jwt('anon') },
    ];
    for (const e of swapped) {
      const d = decide([CONFIRM_FLAG], e);
      expect(d.mode).toBe('refuse');
      expect(await runHarness([CONFIRM_FLAG], e, f.deps)).toBe(2);
    }
    expect(f.lines.join('\n')).not.toContain(pub);
    expect(f.lines.join('\n')).not.toContain(sec);
    expect(f.createClient).not.toHaveBeenCalled();
    expect(f.createAdmin).not.toHaveBeenCalled();
    expect(decide([CONFIRM_FLAG], { ...env, [ENV.publishableKey]: jwt('anon') }).mode).toBe('live');
  });

  it('accepts a live run only with the flag and a matching reference', () => {
    expect(decide([CONFIRM_FLAG], goodEnv()).mode).toBe('live');
  });
});

describe('dry run', () => {
  it('needs no environment and lists every case with a unique id', async () => {
    const cases = allCases();
    const f = makeFakes(cases);
    expect(await runHarness(['--dry-run'], {}, f.deps)).toBe(0);
    const out = f.lines.join('\n');
    for (const c of cases) expect(out).toContain(c.id);
    for (const m of MANUAL_CASES) expect(out).toContain(m.id);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(out).toContain('not yet run');
    expect(f.createClient).not.toHaveBeenCalled();
  });

  it('has at least one case for every table in the migrations and both buckets', () => {
    const dir = path.resolve(import.meta.dirname, '../../supabase/migrations');
    const tables = new Set<string>();
    for (const f of fs.readdirSync(dir)) {
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of sql.matchAll(/create table if not exists public\.([a-z_]+)/g)) {
        if (m[1]) tables.add(m[1]);
      }
    }
    expect(tables.size).toBeGreaterThanOrEqual(13);
    const areas = new Set(allCases().map((c) => c.area));
    for (const t of tables) expect(areas.has(t), `no case for table ${t}`).toBe(true);
    expect(TABLES.map((t) => t.table).sort()).toEqual([...tables].sort());
    expect(areas.has('source-csv')).toBe(true);
    expect(areas.has('backups')).toBe(true);
    // Every table gets the four generated families that apply to it.
    const ids = new Set(allCases().map((c) => c.id));
    expect(ids.has('verification.restored_flag')).toBe(true);
    for (const t of tables) {
      expect(ids.has(`anon.${t}.denied`)).toBe(true);
      expect(ids.has(t === 'app_notices' ? `cross.${t}.read_only` : `cross.${t}.isolation`)).toBe(
        true,
      );
    }
  });
});

describe('record and cleanup', () => {
  const adminLog = (): { admin: AdminPort; calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      admin: {
        createUser: () => Promise.resolve('id'),
        deleteUser: (id) => {
          calls.push(`delete:${id}`);
          return Promise.resolve();
        },
        removeObjects: (b, p) => {
          calls.push(`remove:${b}:${p.join(',')}`);
          return Promise.resolve();
        },
      },
    };
  };
  const mk = (): { rec: Recorder; writes: number[] } => {
    const writes: number[] = [];
    const rec = new Recorder(newRecord('run123abc', REF, new Date()), {
      write: (r) => writes.push(r.users.length),
      read: () => null,
    });
    return { rec, writes };
  };

  it('refuses to delete an account or object that is not in the record', async () => {
    const { rec } = mk();
    const { admin, calls } = adminLog();
    rec.planUser('ac-run123abc-a@example.test');
    rec.userCreated('ac-run123abc-a@example.test', 'user-a');
    const cleaner = new Cleaner(rec, admin);
    await expect(cleaner.deleteUser('someone-else')).rejects.toBeInstanceOf(UnrecordedError);
    await expect(cleaner.removeObject('backups', 'someone-else/x.json')).rejects.toBeInstanceOf(
      UnrecordedError,
    );
    expect(calls).toEqual([]);
    await cleaner.deleteUser('user-a');
    expect(calls).toEqual(['delete:user-a']);
  });

  it('refuses to record an account outside the run namespace or an object outside recorded folders', () => {
    const { rec } = mk();
    expect(() => {
      rec.planUser('real.person@example.test');
    }).toThrow(UnrecordedError);
    rec.planUser('ac-run123abc-a@example.test');
    rec.userCreated('ac-run123abc-a@example.test', 'user-a');
    expect(() => {
      rec.planObject('backups', 'other-user/x.json');
    }).toThrow(UnrecordedError);
    rec.planObject('backups', 'user-a/x.json');
    expect(rec.record.objects).toHaveLength(1);
  });

  it('cleanAll removes only recorded objects and accounts', async () => {
    const { rec } = mk();
    const { admin, calls } = adminLog();
    rec.planUser('ac-run123abc-a@example.test');
    rec.userCreated('ac-run123abc-a@example.test', 'user-a');
    rec.planObject('source-csv', 'user-a/w/f.csv');
    const errors = await new Cleaner(rec, admin).cleanAll();
    expect(errors).toEqual([]);
    expect(calls).toEqual(['remove:source-csv:user-a/w/f.csv', 'delete:user-a']);
    expect(rec.record.status).toBe('cleaned');
  });
});

describe('denial assertions', () => {
  const res = (error: Res['error'], status = 0, data: unknown = null): Promise<Res> =>
    Promise.resolve({ data, error, status });

  it('accepts grant, RLS, constraint and auth denials', async () => {
    await rejected(res({ message: 'denied', code: '42501' }, 403), 'a');
    await rejected(res({ message: 'fk', code: '23503' }, 409), 'b');
    await rejected(res({ message: 'check', code: '23514' }, 400), 'c');
    await rejected(res({ message: 'jwt', code: 'PGRST301' }, 401), 'd');
    await rejected(res({ message: 'x', statusCode: '403' }), 'storage');
    await noRows(res({ message: 'denied', code: '42501' }, 401), 'e');
    await noRows(res(null, 200, []), 'f');
  });

  it('fails as inconclusive on faults, 5xx and malformed requests', async () => {
    const bad: Res['error'][] = [
      { message: 'TypeError: fetch failed', code: '' },
      { message: 'bad gateway', code: '', status: 502 },
      { message: 'column missing', code: 'PGRST204' },
      { message: 'invalid input', code: '22P02' },
      { message: 'not null', code: '23502' },
      { message: 'server error', code: '42501' },
    ];
    for (const e of bad) {
      const status = e?.message === 'server error' ? 500 : 0;
      await expect(rejected(res(e, status), 'x')).rejects.toThrow(/inconclusive/);
      await expect(noRows(res(e, status), 'x')).rejects.toThrow(/inconclusive/);
    }
    expect(isDenial({ data: null, error: null })).toBe(false);
  });

  it('still fails when the request succeeds or returns rows', async () => {
    await expect(rejected(res(null, 200, []), 'x')).rejects.toThrow(/succeeded/);
    await expect(noRows(res(null, 200, [{ id: 1 }]), 'x')).rejects.toThrow(/got data/);
  });
});

describe('cleanup mode', () => {
  it('needs the same flags and replays only the recorded items', async () => {
    const f = makeFakes([okCase]);
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(0);
    const saved = f.writes.at(-1);
    if (!saved) throw new Error('no record written');
    const open: RunRecord = {
      ...saved,
      status: 'running',
      users: saved.users.map((u) => ({ ...u, deleted: false })),
      objects: [{ bucket: 'backups', path: `${saved.users[0]?.id ?? ''}/f.json`, removed: false }],
    };
    const g = makeFakes([okCase]);
    g.deps.store.read = () => structuredClone(open);
    // No confirmation flag: dry run only, nothing contacted.
    await runHarness([CLEANUP_FLAG, 'run123abc'], goodEnv(), g.deps);
    expect(g.createAdmin).not.toHaveBeenCalled();
    expect(await runHarness([CONFIRM_FLAG, CLEANUP_FLAG, 'run123abc'], goodEnv(), g.deps)).toBe(0);
    expect(g.events.filter((e) => e.startsWith('remove:'))).toHaveLength(1);
    expect(g.events.filter((e) => e.startsWith('delete:'))).toHaveLength(2);
    expect(g.createClient).not.toHaveBeenCalled();
  });

  it('refuses a missing record, an invalid run id and a record of another project', async () => {
    const f = makeFakes([okCase]);
    f.deps.store.read = () => null;
    expect(await runHarness([CONFIRM_FLAG, CLEANUP_FLAG, 'run123abc'], goodEnv(), f.deps)).toBe(2);
    expect(await runHarness([CONFIRM_FLAG, CLEANUP_FLAG, '../x'], goodEnv(), f.deps)).toBe(2);
    expect(await runHarness([CONFIRM_FLAG, CLEANUP_FLAG], goodEnv(), f.deps)).toBe(2);
    f.deps.store.read = () => newRecord('run123abc', 'otherprojectref', new Date());
    expect(await runHarness([CONFIRM_FLAG, CLEANUP_FLAG, 'run123abc'], goodEnv(), f.deps)).toBe(2);
    expect(f.createAdmin).not.toHaveBeenCalled();
  });
});

describe('guards pinned', () => {
  it('Cleaner.deleteUser refuses an account outside the run email namespace', async () => {
    const record = newRecord('run123abc', REF, new Date());
    record.users.push({ email: 'real.person@example.test', id: 'real-id', deleted: false });
    const calls: string[] = [];
    const admin: AdminPort = {
      createUser: () => Promise.resolve('x'),
      deleteUser: (id) => {
        calls.push(id);
        return Promise.resolve();
      },
      removeObjects: () => Promise.resolve(),
    };
    const cleaner = new Cleaner(
      new Recorder(record, { write: () => undefined, read: () => null }),
      admin,
    );
    await expect(cleaner.deleteUser('real-id')).rejects.toBeInstanceOf(UnrecordedError);
    expect((await cleaner.cleanAll()).join(' ')).toContain('not namespaced');
    expect(calls).toEqual([]);
  });

  it('writes an object to the record before the case uploads it', async () => {
    const f = makeFakes([]);
    const order: AccessCase = {
      ...okCase,
      id: 'test.order',
      run: (ctx) => {
        const path = `${ctx.a.id}/f.json`;
        const before = f.writes.some((w) => w.objects.some((o) => o.path === path));
        f.events.push(`before-record-seen:${String(before)}`);
        ctx.recordObject('backups', path);
        f.events.push(
          `recorded-first:${String(f.writes.at(-1)?.objects.some((o) => o.path === path))}`,
        );
        f.events.push('upload');
        return Promise.resolve();
      },
    };
    f.deps.cases = [order];
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(0);
    expect(f.events).toContain('recorded-first:true');
    expect(f.events.indexOf('recorded-first:true')).toBeLessThan(f.events.indexOf('upload'));
    const lastWrite = f.events.lastIndexOf('write:2', f.events.indexOf('upload'));
    expect(lastWrite).toBeGreaterThan(-1);
  });

  it('seeding records every object before uploading it', () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, 'seed.ts'), 'utf8');
    const uploads = [...src.matchAll(/\.upload\(/g)].map((m) => m.index);
    expect(uploads.length).toBeGreaterThan(0);
    for (const at of uploads) {
      const preceding = src.slice(0, at);
      expect(preceding.lastIndexOf('ctx.recordObject(')).toBeGreaterThan(
        preceding.lastIndexOf('.upload('),
      );
    }
  });

  it('keeps the secret key, publishable key and passwords out of logs and the record', async () => {
    const f = makeFakes([okCase]);
    const env = goodEnv();
    const pub = ['pub', 'canary', 'value'].join('-');
    const sec = ['sec', 'canary', 'value'].join('-');
    env[ENV.publishableKey] = pub;
    env[ENV.secretKey] = sec;
    const passwords: string[] = [];
    f.deps.createPublishableClient = () =>
      ({
        auth: {
          signInWithPassword: (c: { password: string }) => {
            passwords.push(c.password);
            return Promise.resolve({ data: { user: { id: 'x' } }, error: null });
          },
        },
      }) as unknown as Client;
    const boom: AccessCase = {
      ...okCase,
      id: 'test.boom',
      run: () => Promise.reject(new Error('x')),
    };
    f.deps.cases = [okCase, boom];
    await runHarness([CONFIRM_FLAG], env, f.deps);
    expect(passwords.length).toBeGreaterThanOrEqual(2);
    const haystack = `${f.lines.join('\n')}\n${JSON.stringify(f.writes)}\n${f.events.join('\n')}`;
    for (const secret of [pub, sec, ...passwords]) expect(haystack).not.toContain(secret);
  });
});

describe('live run with fakes', () => {
  it('writes the record before each account is created', async () => {
    const f = makeFakes([okCase]);
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(0);
    const firstCreate = f.events.findIndex((e) => e.startsWith('create:'));
    expect(firstCreate).toBeGreaterThan(0);
    expect(f.events[firstCreate - 1]).toBe('write:1');
    const secondCreate = f.events.findIndex((e, i) => i > firstCreate && e.startsWith('create:'));
    expect(f.events[secondCreate - 1]).toBe('write:2');
    expect(f.events.filter((e) => e.startsWith('create:ac-run123abc-'))).toHaveLength(2);
  });

  it('runs cleanup in finally when a case fails, and exits with failure', async () => {
    const boom: AccessCase = {
      ...okCase,
      id: 'test.boom',
      run: () => Promise.reject(new Error('boom')),
    };
    const f = makeFakes([boom]);
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(1);
    expect(f.events.filter((e) => e.startsWith('delete:'))).toHaveLength(2);
    expect(f.lines.join('\n')).toContain('FAIL  test.boom');
  });

  it('runs cleanup when setup throws after the first account exists', async () => {
    const f = makeFakes([okCase]);
    f.deps.seed = () => Promise.reject(new Error('seed failed'));
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(1);
    expect(f.events.filter((e) => e.startsWith('delete:'))).toHaveLength(2);
  });

  it('records an object before a case uploads it and removes it in cleanup', async () => {
    const upload: AccessCase = {
      ...okCase,
      id: 'test.upload',
      run: (ctx) => {
        ctx.recordObject('backups', `${ctx.a.id}/f.json`);
        return Promise.resolve();
      },
    };
    const f = makeFakes([upload]);
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(0);
    expect(f.events.some((e) => e.startsWith('remove:backups:'))).toBe(true);
    const last = f.writes[f.writes.length - 1];
    expect(last?.status).toBe('cleaned');
  });

  it('reports a failed account creation without deleting anything unrecorded', async () => {
    const f = makeFakes([okCase]);
    f.admin.createUser = () => Promise.reject(new Error('no'));
    f.deps.createAdmin = () => f.admin;
    expect(await runHarness([CONFIRM_FLAG], goodEnv(), f.deps)).toBe(1);
    expect(f.events.filter((e) => e.startsWith('delete:'))).toHaveLength(0);
  });
});

/** Composite foreign keys parsed from supabase/migrations: child table to its references. */
interface Fk {
  cols: string[];
  parent: string;
  parentCols: string[];
}

function parseForeignKeys(): Map<string, Fk[]> {
  const dir = path.resolve(import.meta.dirname, '../../supabase/migrations');
  const out = new Map<string, Fk[]>();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.sql'))) {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const parts = sql.split(/create table (?:if not exists )?public\.(\w+)/i);
    for (let i = 1; i < parts.length; i += 2) {
      const table = parts[i] ?? '';
      const body = (parts[i + 1] ?? '').split(/;\s*\n/)[0] ?? '';
      const re = /foreign key \(([^)]+)\)\s+references public\.(\w+) \(([^)]+)\)/gi;
      for (const m of body.matchAll(re)) {
        const split = (x: string | undefined): string[] =>
          (x ?? '').split(',').map((c) => c.trim());
        const list = out.get(table) ?? [];
        list.push({ cols: split(m[1]), parent: m[2] ?? '', parentCols: split(m[3]) });
        out.set(table, list);
      }
    }
  }
  return out;
}

type FakeRow = Record<string, unknown>;

/** A stub of the table API that enforces the parsed composite foreign keys on insert. */
function fakeDb(userId: string, preload: Record<string, FakeRow[]>) {
  const fks = parseForeignKeys();
  const data = new Map<string, FakeRow[]>(Object.entries(preload).map(([k, v]) => [k, [...v]]));
  const log: string[] = [];
  const insert = (table: string, input: FakeRow): Res => {
    const row: FakeRow = { user_id: userId, ...input };
    for (const fk of fks.get(table) ?? []) {
      const vals = fk.cols.map((c) => row[c]);
      if (vals.some((v) => v === null || v === undefined)) continue;
      const found = (data.get(fk.parent) ?? []).some((p) =>
        fk.parentCols.every((c, i) => p[c] === vals[i]),
      );
      if (!found) {
        log.push(`fail:${table}`);
        return {
          data: null,
          error: { code: '23503', message: `${table} (${fk.cols.join(',')}) -> ${fk.parent}` },
        };
      }
    }
    data.set(table, [...(data.get(table) ?? []), row]);
    log.push(`insert:${table}`);
    return { data: null, error: null };
  };
  const client = {
    from: (table: string) => ({
      insert: (row: FakeRow) => Promise.resolve(insert(table, row)),
      delete: () => ({
        eq: (col: string, val: unknown) => {
          for (const [t, list] of data) {
            data.set(
              t,
              list.filter((r) => r[col] !== val && !(table === 'worlds' && r.world_id === val)),
            );
          }
          log.push(`delete:${table}`);
          return Promise.resolve({ data: null, error: null } as Res);
        },
      }),
    }),
  } as unknown as Client;
  return { client, log, data };
}

describe('positive control per owned table', () => {
  let n = 0;
  const g: Gen = {
    uuid: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`,
    hex: (b) => (n += 1).toString(16).padStart(b * 2, '0'),
  };
  const userId = 'b0000000-0000-4000-8000-000000000001';
  const seed = {
    worldId: 'w-main',
    entityKeys: ['e1', 'e2'] as [string, string],
    relationshipKey: 'r1',
    openWorldId: 'w-open',
    scenarioId: 's1',
    resultId: 'res1',
    reportId: 'rep1',
    eventId: 'ev1',
    txId: 'tx1',
    checkId: 'ck1',
    sourceFileId: 'sf1',
    sourcePath: '',
    backupId: 'bk1',
    backupPath: '',
  };
  const preload = (): Record<string, FakeRow[]> => ({
    worlds: [{ id: seed.worldId, user_id: userId }],
    scenarios: [{ id: seed.scenarioId, world_id: seed.worldId, user_id: userId }],
    scenario_results: [
      { id: seed.resultId, scenario_id: seed.scenarioId, world_id: seed.worldId, user_id: userId },
    ],
    provenance_events: [{ id: seed.eventId, world_id: seed.worldId, user_id: userId }],
  });

  it('parses composite foreign keys from the migrations', () => {
    const fks = parseForeignKeys();
    expect(fks.get('relationships')?.map((f) => f.cols.join(','))).toEqual(
      expect.arrayContaining([
        'world_id,user_id',
        'world_id,source_key',
        'world_id,destination_key',
      ]),
    );
  });

  for (const spec of TABLES.filter((t) => t.owned)) {
    it(`${spec.table}: control creates its parents, then inserts, then removes the scratch world`, async () => {
      const db = fakeDb(userId, preload());
      await positiveControl(db.client, userId, seed, spec, g);
      // Scratch world first, the control row inserted, the scratch world deleted last.
      expect(db.log[0]).toBe('insert:worlds');
      expect(db.log).toContain(`insert:${spec.table}`);
      expect(db.log.some((l) => l.startsWith('fail:'))).toBe(false);
      expect(db.log[db.log.length - 1]).toBe('delete:worlds');
      const prereqs = spec.prerequisites?.(userId, seed) ?? [];
      const firstOwn = db.log.indexOf(`insert:${spec.table}`);
      for (const p of prereqs) expect(db.log.indexOf(`insert:${p.table}`)).toBeLessThan(firstOwn);
      // Nothing from the scratch world remains.
      expect((db.data.get('entities') ?? []).some((r) => r.world_id !== seed.worldId)).toBe(false);
    });
  }

  it('relationships needs its prerequisites: without them the foreign keys refuse the row', async () => {
    const spec = TABLES.find((t) => t.table === 'relationships');
    expect(spec).toBeDefined();
    if (!spec) return;
    const db = fakeDb(userId, preload());
    await expect(
      positiveControl(db.client, userId, seed, { ...spec, prerequisites: undefined }, g),
    ).rejects.toThrow(/control/);
    expect(db.log[db.log.length - 1]).toBe('delete:worlds');
  });

  it('every forge case runs the positive control before any rejection', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, 'cases-tables.ts'), 'utf8');
    const forge = src.slice(
      src.indexOf('function forgeCases'),
      src.indexOf('function immutableCases'),
    );
    expect(forge.indexOf('positiveControl(')).toBeGreaterThan(-1);
    expect(forge.indexOf('positiveControl(')).toBeLessThan(forge.indexOf('await rejected('));
  });
});

describe('cleanup replay of a loaded record', () => {
  it('refuses an object whose folder is not a recorded account', async () => {
    const rec = newRecord('run123abc', REF, new Date('2026-01-01T00:00:00Z'));
    rec.users.push({ email: 'ac-run123abc-a@example.test', id: 'u1', deleted: false });
    rec.objects.push({ bucket: 'backups', path: 'someone-else/f.json', removed: false });
    const removed: string[] = [];
    const admin: AdminPort = {
      createUser: () => Promise.resolve('x'),
      deleteUser: () => Promise.resolve(),
      removeObjects: (_b, p) => {
        removed.push(...p);
        return Promise.resolve();
      },
    };
    const cleaner = new Cleaner(
      new Recorder(rec, { write: () => undefined, read: () => null }),
      admin,
    );
    await expect(cleaner.removeObject('backups', 'someone-else/f.json')).rejects.toBeInstanceOf(
      UnrecordedError,
    );
    expect(removed).toHaveLength(0);
  });
});
