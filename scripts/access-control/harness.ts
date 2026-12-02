/**
 * Harness orchestration. Everything that touches the network goes through `HarnessDeps`, which
 * is only called after the gate in config.ts passes. Tests inject fakes.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { decide, CLEANUP_FLAG, CONFIRM_FLAG, ENV, type LiveConfig } from './config.ts';
import { Cleaner, messageOf, newRecord, Recorder, testEmail, type RecordStore } from './record.ts';
import type {
  AccessCase,
  Actor,
  AdminPort,
  CaseContext,
  Client,
  ManualCase,
  Seed,
} from './types.ts';

export interface HarnessDeps {
  cases: AccessCase[];
  manual: ManualCase[];
  store: RecordStore;
  createPublishableClient: (config: LiveConfig) => Client;
  createAdmin: (config: LiveConfig) => AdminPort;
  seed: (ctx: CaseContext, actor: Actor) => Promise<Seed>;
  newRunId: () => string;
  now: () => Date;
  log: (line: string) => void;
}

export interface CaseResult {
  id: string;
  ok: boolean;
  message: string;
}

export const EMPTY_SEED: Seed = {
  worldId: '',
  entityKeys: ['', ''],
  relationshipKey: '',
  openWorldId: '',
  scenarioId: '',
  resultId: '',
  reportId: '',
  eventId: '',
  txId: '',
  checkId: '',
  sourceFileId: '',
  sourcePath: '',
  backupId: '',
  backupPath: '',
};

export function listCases(
  deps: Pick<HarnessDeps, 'cases' | 'manual' | 'log'>,
  note: string | null,
): void {
  const { cases, manual, log } = deps;
  log('Access-control suite: dry run. No network call is made and no environment is needed.');
  if (note) log(note);
  log('');
  log(`Automated cases (${String(cases.length)}):`);
  for (const c of cases) log(`  ${c.id}  [${c.area}]  ${c.description}`);
  log('');
  log(`Manual checks (${String(manual.length)}):`);
  for (const m of manual) log(`  ${m.id}  ${m.description}\n      why manual: ${m.reason}`);
  log('');
  log(
    `To run live: set the ${Object.values(ENV).join(', ')} variables, then pass ${CONFIRM_FLAG}.`,
  );
  log('Read docs/access-control-tests.md first. Status of the suite: not yet run.');
}

/** Returns the process exit code: 0 pass or dry run, 1 a case or cleanup failed, 2 refused. */
export async function runHarness(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  deps: HarnessDeps,
): Promise<number> {
  const decision = decide(argv, env);
  if (decision.mode === 'refuse') {
    deps.log(`Refused: ${decision.reason}. Nothing was contacted.`);
    return 2;
  }
  if (decision.mode === 'dry-run') {
    listCases(deps, decision.note);
    return 0;
  }
  if (decision.mode === 'cleanup') return runCleanup(decision.config, decision.runId, deps);
  return runLive(decision.config, deps);
}

/** Replays a saved record through the same `Cleaner` guards. Removes only recorded items. */
async function runCleanup(config: LiveConfig, runId: string, deps: HarnessDeps): Promise<number> {
  const { log } = deps;
  const saved = deps.store.read(runId);
  if (saved?.runId !== runId || !Array.isArray(saved.users) || !Array.isArray(saved.objects)) {
    log(`Refused: no usable record for run ${runId}. Nothing was contacted.`);
    return 2;
  }
  if (saved.projectRef !== config.projectRef) {
    log(`Refused: record ${runId} belongs to another project. Nothing was contacted.`);
    return 2;
  }
  const rec = new Recorder(saved, deps.store);
  const errors = await new Cleaner(rec, deps.createAdmin(config)).cleanAll();
  for (const e of errors) log(`  CLEANUP FAILED  ${e}`);
  if (errors.length === 0)
    log(`Cleanup of run ${runId} finished: every recorded item was removed.`);
  return errors.length === 0 ? 0 : 1;
}

async function runLive(config: LiveConfig, deps: HarnessDeps): Promise<number> {
  const { log } = deps;
  const runId = deps.newRunId();
  const rec = new Recorder(newRecord(runId, config.projectRef, deps.now()), deps.store);
  const admin = deps.createAdmin(config);
  const cleaner = new Cleaner(rec, admin);
  const results: CaseResult[] = [];
  log(`Live run ${runId} on project ${config.projectRef}. Record: ${runId}.json`);
  log(`If this process is killed, run again with ${CLEANUP_FLAG} ${runId} and the same flags.`);

  try {
    rec.record.status = 'running';
    rec.save();
    const actors: Partial<Record<'a' | 'b', Actor>> = {};
    for (const side of ['a', 'b'] as const) {
      const email = testEmail(runId, side, config.emailDomain);
      const password = randomBytes(24).toString('base64url');
      rec.planUser(email);
      const id = await admin.createUser(email, password);
      rec.userCreated(email, id);
      const client = deps.createPublishableClient(config);
      const login = await client.auth.signInWithPassword({ email, password });
      if (login.error)
        throw new Error(`sign-in as test user ${side} failed: ${login.error.message}`);
      actors[side] = { id, email, password, client, seed: EMPTY_SEED };
    }
    const a = actors.a;
    const b = actors.b;
    if (!a || !b) throw new Error('test accounts were not created');

    const newClient = (): Client => deps.createPublishableClient(config);
    const ctx: CaseContext = {
      anon: newClient(),
      a,
      b,
      uuid: () => randomUUID(),
      hex: (n) => randomBytes(n).toString('hex'),
      newClient,
      signIn: async (actor) => {
        const c = newClient();
        const r = await c.auth.signInWithPassword({ email: actor.email, password: actor.password });
        if (r.error) throw new Error(`sign-in failed: ${r.error.message}`);
        return c;
      },
      recordObject: (bucket, path) => {
        rec.planObject(bucket, path);
      },
    };

    a.seed = await deps.seed(ctx, a);
    b.seed = await deps.seed(ctx, b);

    for (const c of deps.cases) {
      try {
        await c.run(ctx);
        results.push({ id: c.id, ok: true, message: '' });
        log(`  PASS  ${c.id}`);
      } catch (e) {
        results.push({ id: c.id, ok: false, message: messageOf(e) });
        log(`  FAIL  ${c.id}: ${messageOf(e)}`);
      }
    }
  } catch (e) {
    results.push({ id: 'setup', ok: false, message: messageOf(e) });
    log(`  FAIL  setup: ${messageOf(e)}`);
  } finally {
    const errors = await cleaner.cleanAll();
    for (const e of errors) log(`  CLEANUP FAILED  ${e}`);
    if (errors.length === 0)
      log('Cleanup finished: every recorded account and object was removed.');
    if (errors.length > 0) results.push({ id: 'cleanup', ok: false, message: errors.join('; ') });
  }

  const failed = results.filter((r) => !r.ok).length;
  const passed = results.filter((r) => r.ok).length;
  log(`Result: ${String(passed)} passed, ${String(failed)} failed.`);
  for (const m of deps.manual) log(`  MANUAL  ${m.id}`);
  return failed === 0 ? 0 : 1;
}
