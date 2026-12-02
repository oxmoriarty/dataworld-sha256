/**
 * Argument and environment gate for the access-control harness (R-13.5 AC3, R-14.8 AC2).
 *
 * Pure functions. Nothing here touches the network or the file system. The decision is made
 * before any client is created, so a refused run cannot reach the project.
 */

import { isValidRunId } from './record.ts';

export const CONFIRM_FLAG = '--i-understand-this-touches-the-project';
export const DRY_RUN_FLAG = '--dry-run';
export const CLEANUP_FLAG = '--cleanup';

/** Environment variable names (values come from a non-committed environment, never the repo). */
export const ENV = {
  url: 'ACCESS_CONTROL_SUPABASE_URL',
  publishableKey: 'ACCESS_CONTROL_PUBLISHABLE_KEY',
  secretKey: 'ACCESS_CONTROL_SECRET_KEY',
  emailDomain: 'ACCESS_CONTROL_EMAIL_DOMAIN',
  confirmRef: 'ACCESS_CONTROL_CONFIRM_PROJECT_REF',
} as const;

export interface Args {
  dryRun: boolean;
  confirmed: boolean;
  /** Run id given to `--cleanup`, '' when the value is missing, null when the flag is absent. */
  cleanup: string | null;
  unknown: string[];
}

export interface LiveConfig {
  url: string;
  projectRef: string;
  publishableKey: string;
  secretKey: string;
  emailDomain: string;
}

export type Decision =
  | { mode: 'dry-run'; note: string | null }
  | { mode: 'live'; config: LiveConfig }
  | { mode: 'cleanup'; config: LiveConfig; runId: string }
  | { mode: 'refuse'; reason: string };

export function parseArgs(argv: readonly string[]): Args {
  const args: Args = { dryRun: false, confirmed: false, cleanup: null, unknown: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? '';
    if (a === DRY_RUN_FLAG) args.dryRun = true;
    else if (a === CONFIRM_FLAG) args.confirmed = true;
    else if (a === CLEANUP_FLAG) {
      args.cleanup = argv[i + 1] ?? '';
      i += 1;
    } else args.unknown.push(a);
  }
  return args;
}

/** The project reference is the first label of `https://<ref>.supabase.co`. Null otherwise. */
export function projectRefFromUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const m = /^([a-z0-9]{8,40})\.supabase\.co$/.exec(parsed.hostname);
  return m?.[1] ?? null;
}

/** Role claim of a JWT-shaped key, or null when the key is not a decodable JWT. */
function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof claims === 'object' && claims !== null && 'role' in claims) {
      const role = claims.role;
      return typeof role === 'string' ? role : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Returns a reason when the two keys look swapped or identical, else null. The reason never
 * contains key material. Only the `sb_secret_`/`sb_publishable_` prefixes and a JWT `role` claim
 * are inspected.
 */
export function keyProblem(publishableKey: string, secretKey: string): string | null {
  if (publishableKey === secretKey) return 'the publishable and secret keys are identical';
  const pubRole = jwtRole(publishableKey);
  const secRole = jwtRole(secretKey);
  if (publishableKey.startsWith('sb_secret_') || pubRole === 'service_role') {
    return `${ENV.publishableKey} holds a secret (service role) key`;
  }
  if (secretKey.startsWith('sb_publishable_') || secRole === 'anon') {
    return `${ENV.secretKey} holds a publishable (anon) key`;
  }
  return null;
}

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

/**
 * Decides what the run may do. Default is a dry run. A live run needs the confirmation flag AND
 * the environment variable naming the project reference derived from the URL.
 */
export function decide(argv: readonly string[], env: Record<string, string | undefined>): Decision {
  const args = parseArgs(argv);
  if (args.unknown.length > 0) {
    return { mode: 'refuse', reason: `unknown argument: ${args.unknown.join(' ')}` };
  }
  if (args.dryRun) return { mode: 'dry-run', note: null };
  if (args.cleanup !== null && !isValidRunId(args.cleanup)) {
    return { mode: 'refuse', reason: `${CLEANUP_FLAG} needs a valid run id` };
  }
  if (!args.confirmed) {
    return {
      mode: 'dry-run',
      note: `Live run refused: ${CONFIRM_FLAG} was not given. Showing the dry run instead.`,
    };
  }

  const missing = Object.values(ENV).filter((name) => !env[name]);
  if (missing.length > 0) {
    return { mode: 'refuse', reason: `missing environment variables: ${missing.join(', ')}` };
  }
  const url = env[ENV.url] ?? '';
  const ref = projectRefFromUrl(url);
  if (ref === null) {
    return {
      mode: 'refuse',
      reason: `${ENV.url} must be https://<project-ref>.supabase.co`,
    };
  }
  if (env[ENV.confirmRef] !== ref) {
    return {
      mode: 'refuse',
      reason: `${ENV.confirmRef} does not equal the project reference derived from ${ENV.url}`,
    };
  }
  const keys = keyProblem(env[ENV.publishableKey] ?? '', env[ENV.secretKey] ?? '');
  if (keys !== null) return { mode: 'refuse', reason: keys };
  const emailDomain = (env[ENV.emailDomain] ?? '').toLowerCase();
  if (!DOMAIN.test(emailDomain)) {
    return { mode: 'refuse', reason: `${ENV.emailDomain} is not a valid domain` };
  }
  const config: LiveConfig = {
    url,
    projectRef: ref,
    publishableKey: env[ENV.publishableKey] ?? '',
    secretKey: env[ENV.secretKey] ?? '',
    emailDomain,
  };
  if (args.cleanup !== null) return { mode: 'cleanup', config, runId: args.cleanup };
  return { mode: 'live', config };
}
