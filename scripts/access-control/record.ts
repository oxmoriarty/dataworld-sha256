/**
 * Run record and cleanup (R-13.5 AC3, R-14.8 AC2).
 *
 * The record is written to disk BEFORE each account is created and before each object is
 * uploaded. Cleanup removes only what the record lists, and refuses anything else.
 */
import type { AdminPort, RunRecord } from './types.ts';

export const RUN_DIR = '.access-control-runs';
export const EMAIL_PREFIX = 'ac-';

/** Where the record is persisted. Synchronous so a write is complete before the next call. */
export interface RecordStore {
  write: (record: RunRecord) => void;
  /** Loads a saved record for `--cleanup`. Null when there is none. */
  read: (runId: string) => RunRecord | null;
}

export class UnrecordedError extends Error {
  constructor(what: string) {
    super(`Refusing to touch ${what}: it is not in the run record.`);
    this.name = 'UnrecordedError';
  }
}

export function newRecord(runId: string, projectRef: string, now: Date): RunRecord {
  return {
    runId,
    projectRef,
    startedAt: now.toISOString(),
    status: 'started',
    users: [],
    objects: [],
  };
}

export function testEmail(runId: string, side: 'a' | 'b', domain: string): string {
  return `${EMAIL_PREFIX}${runId}-${side}@${domain}`;
}

/** Run ids are lower-case letters and digits only, so they are safe inside an email and a path. */
export function isValidRunId(runId: string): boolean {
  return /^[a-z0-9]{6,24}$/.test(runId);
}

export class Recorder {
  readonly record: RunRecord;
  private readonly store: RecordStore;

  constructor(record: RunRecord, store: RecordStore) {
    this.record = record;
    this.store = store;
    this.save();
  }

  save(): void {
    this.store.write(this.record);
  }

  /** Records the intent to create an account. Call BEFORE `createUser`. */
  planUser(email: string): void {
    if (!email.startsWith(`${EMAIL_PREFIX}${this.record.runId}-`)) {
      throw new UnrecordedError(`account ${email} (not namespaced for this run)`);
    }
    this.record.users.push({ email, id: null, deleted: false });
    this.save();
  }

  /** Records the id that `createUser` returned. */
  userCreated(email: string, id: string): void {
    const u = this.record.users.find((x) => x.email === email);
    if (!u) throw new UnrecordedError(`account ${email}`);
    u.id = id;
    this.save();
  }

  /** Records an object BEFORE it is uploaded. The path must be inside a recorded user's folder. */
  planObject(bucket: string, path: string): void {
    const folder = path.split('/')[0] ?? '';
    if (!this.record.users.some((u) => u.id !== null && u.id === folder)) {
      throw new UnrecordedError(`object ${bucket}/${path} (folder is not a recorded account)`);
    }
    if (!this.record.objects.some((o) => o.bucket === bucket && o.path === path)) {
      this.record.objects.push({ bucket, path, removed: false });
      this.save();
    }
  }
}

/** Deletes only what the record lists. */
export class Cleaner {
  private readonly rec: Recorder;
  private readonly admin: AdminPort;

  constructor(rec: Recorder, admin: AdminPort) {
    this.rec = rec;
    this.admin = admin;
  }

  async removeObject(bucket: string, path: string): Promise<void> {
    const o = this.rec.record.objects.find((x) => x.bucket === bucket && x.path === path);
    if (!o) throw new UnrecordedError(`object ${bucket}/${path}`);
    // Re-checked at replay: a loaded record is trusted only for paths inside a recorded account.
    const folder = path.split('/')[0] ?? '';
    if (!this.rec.record.users.some((u) => u.id !== null && u.id === folder)) {
      throw new UnrecordedError(`object ${bucket}/${path} (folder is not a recorded account)`);
    }
    await this.admin.removeObjects(bucket, [path]);
    o.removed = true;
    this.rec.save();
  }

  async deleteUser(id: string): Promise<void> {
    const u = this.rec.record.users.find((x) => x.id === id);
    if (!u) throw new UnrecordedError(`account ${id}`);
    if (!u.email.startsWith(`${EMAIL_PREFIX}${this.rec.record.runId}-`)) {
      throw new UnrecordedError(`account ${id} (not namespaced for this run)`);
    }
    await this.admin.deleteUser(id);
    u.deleted = true;
    this.rec.save();
  }

  /** Removes every recorded object, then every recorded account. Returns the error messages. */
  async cleanAll(): Promise<string[]> {
    const errors: string[] = [];
    for (const o of [...this.rec.record.objects]) {
      if (o.removed) continue;
      try {
        await this.removeObject(o.bucket, o.path);
      } catch (e) {
        errors.push(`object ${o.bucket}/${o.path}: ${messageOf(e)}`);
      }
    }
    for (const u of [...this.rec.record.users]) {
      if (u.deleted) continue;
      if (u.id === null) {
        errors.push(
          `account ${u.email}: creation was started but no id was recorded; check the Auth users list`,
        );
        continue;
      }
      try {
        await this.deleteUser(u.id);
      } catch (e) {
        errors.push(`account ${u.email}: ${messageOf(e)}`);
      }
    }
    this.rec.record.status = errors.length === 0 ? 'cleaned' : 'cleanup-failed';
    this.rec.save();
    return errors;
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
