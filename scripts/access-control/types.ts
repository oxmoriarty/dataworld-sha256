/**
 * Shared types for the owner-run access-control suite (P16.4, R-19.1, R-13.5 AC3, R-14.8 AC2).
 * Nothing under scripts/access-control is imported by the app, and CI never runs it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type Client = SupabaseClient;

/** Ids of the rows one test user owns after seeding. */
export interface Seed {
  /** A complete world with 2 entities, 1 relationship and a layout. */
  worldId: string;
  entityKeys: [string, string];
  relationshipKey: string;
  /** A world that stays in `uploading`, with 2 entities. Targets for forged inserts. */
  openWorldId: string;
  scenarioId: string;
  resultId: string;
  reportId: string;
  eventId: string;
  txId: string;
  checkId: string;
  sourceFileId: string;
  sourcePath: string;
  backupId: string;
  backupPath: string;
}

export interface Actor {
  id: string;
  email: string;
  password: string;
  client: Client;
  /** Filled in by seeding. */
  seed: Seed;
}

export interface CaseContext {
  /** Publishable key only, no session. */
  anon: Client;
  a: Actor;
  b: Actor;
  /** A fresh random UUID. */
  uuid: () => string;
  /** `bytes` random bytes as lower-case hex, without a prefix. */
  hex: (bytes: number) => string;
  /** A new publishable-key client with no session. */
  newClient: () => Client;
  /** A new client signed in as the actor with the recorded test password. */
  signIn: (actor: Actor) => Promise<Client>;
  /** Records a Storage object in the run record BEFORE it is uploaded. */
  recordObject: (bucket: string, path: string) => void;
}

export interface AccessCase {
  /** Unique, dot separated. */
  id: string;
  /** Table name, bucket name or topic. Used to prove every table has a case. */
  area: string;
  description: string;
  /** Requirement ids this case supports. */
  requirements: string[];
  run: (ctx: CaseContext) => Promise<void>;
}

/** A check the harness cannot perform. It is listed so nothing is silently skipped. */
export interface ManualCase {
  id: string;
  description: string;
  reason: string;
}

/** Narrow admin surface. The only privileged operations the harness performs. */
export interface AdminPort {
  createUser: (email: string, password: string) => Promise<string>;
  deleteUser: (id: string) => Promise<void>;
  removeObjects: (bucket: string, paths: string[]) => Promise<void>;
}

export interface RunRecordUser {
  email: string;
  /** null until createUser returned. */
  id: string | null;
  deleted: boolean;
}

export interface RunRecordObject {
  bucket: string;
  path: string;
  removed: boolean;
}

/** The git-ignored file that says what this run created. Cleanup never goes beyond it. */
export interface RunRecord {
  runId: string;
  projectRef: string;
  startedAt: string;
  status: 'started' | 'running' | 'cleaned' | 'cleanup-failed';
  users: RunRecordUser[];
  objects: RunRecordObject[];
}
