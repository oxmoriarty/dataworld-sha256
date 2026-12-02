/**
 * Owner-run access-control suite (P16.4, R-19.1, R-13.5 AC3, R-14.8 AC2).
 *
 *   npm run test:access-control                       dry run: lists every case, no network
 *   npm run test:access-control -- --i-understand-this-touches-the-project   live run
 *   npm run test:access-control -- --i-understand-this-touches-the-project --cleanup <runId>
 *                                                     removes what a killed run recorded
 *
 * Never run by CI and never imported by the app. A live run needs the confirmation flag AND
 * ACCESS_CONTROL_CONFIRM_PROJECT_REF equal to the project reference in the URL. Values come from
 * the process environment or the git-ignored file `.env.access-control.local`.
 * See docs/access-control-tests.md.
 */
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { allCases, MANUAL_CASES } from './cases.ts';
import { RUN_DIR, isValidRunId, type RecordStore } from './record.ts';
import { runHarness, type HarnessDeps } from './harness.ts';
import { seedActor } from './seed.ts';
import type { AdminPort, RunRecord } from './types.ts';

const LOCAL_ENV_FILE = '.env.access-control.local';

function loadLocalEnv(): void {
  if (fs.existsSync(LOCAL_ENV_FILE)) process.loadEnvFile(LOCAL_ENV_FILE);
}

const fileStore: RecordStore = {
  write: (record) => {
    if (!isValidRunId(record.runId)) throw new Error('invalid run id');
    fs.mkdirSync(RUN_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(RUN_DIR, `${record.runId}.json`),
      `${JSON.stringify(record, null, 2)}\n`,
    );
  },
  read: (runId) => {
    if (!isValidRunId(runId)) return null;
    const file = path.join(RUN_DIR, `${runId}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as RunRecord;
  },
};

const authOptions = { auth: { persistSession: false, autoRefreshToken: false } } as const;

const deps: HarnessDeps = {
  cases: allCases(),
  manual: MANUAL_CASES,
  store: fileStore,
  createPublishableClient: (config) => createClient(config.url, config.publishableKey, authOptions),
  createAdmin: (config): AdminPort => {
    const admin = createClient(config.url, config.secretKey, authOptions);
    return {
      createUser: async (email, password) => {
        const { data, error } = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
        });
        if (error) throw new Error(`createUser failed: ${error.message}`);
        return data.user.id;
      },
      deleteUser: async (id) => {
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error) throw new Error(`deleteUser failed: ${error.message}`);
      },
      removeObjects: async (bucket, paths) => {
        const { error } = await admin.storage.from(bucket).remove(paths);
        if (error) throw new Error(`remove failed: ${error.message}`);
      },
    };
  },
  seed: seedActor,
  newRunId: () => `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`,
  now: () => new Date(),
  log: (line) => {
    console.log(line);
  },
};

loadLocalEnv();
process.exitCode = await runHarness(process.argv.slice(2), process.env, deps);
