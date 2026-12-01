/**
 * Supabase frontend configuration validation (R-13.5 AC1, AC2).
 *
 * Only the project URL and the publishable key are accepted. Errors use the core `validation`
 * shape with fixed field names and issue codes. They never contain the configuration values.
 * This file has no SDK import, so it is safe to unit test without the Supabase client.
 */
import {
  err,
  ok,
  validation,
  type Result,
  type ValidationError,
  type ValidationIssue,
} from '../../core/result';

export const SUPABASE_URL_VAR = 'VITE_SUPABASE_URL';
export const SUPABASE_KEY_VAR = 'VITE_SUPABASE_PUBLISHABLE_KEY';

export interface SupabaseConfig {
  readonly url: string;
  readonly publishableKey: string;
}

export interface SupabaseConfigOptions {
  /** True for a production build: the URL must then use HTTPS. */
  readonly production: boolean;
}

export type SupabaseConfigError = ValidationError;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function urlIssue(raw: unknown, production: boolean): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return 'missing';
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return 'malformed';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'unsupported_protocol';
  if (u.protocol === 'http:' && (production || !LOCAL_HOSTS.has(u.hostname))) return 'insecure';
  if (u.username !== '' || u.password !== '') return 'embedded_credentials';
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '') {
    return 'unexpected_path';
  }
  return null;
}

function jwtRole(token: string): string | null {
  const part = token.split('.')[1];
  if (part === undefined) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const parsed: unknown = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const role = (parsed as { role?: unknown }).role;
    return typeof role === 'string' ? role : null;
  } catch {
    return null;
  }
}

function keyIssue(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return 'missing';
  const key = raw.trim();
  if (/\s/.test(key)) return 'malformed';
  if (key.startsWith('sb_secret_')) return 'secret_key';
  if (key.startsWith('sb_publishable_'))
    return key.length > 'sb_publishable_'.length ? null : 'malformed';
  if (key.startsWith('eyJ')) {
    // Legacy public key: a JWT whose role is anon. Any other role, or an unreadable token, fails.
    return jwtRole(key) === 'anon' ? null : 'secret_key';
  }
  return 'unrecognized_format';
}

/** Pure validation of the two approved public variables. Unknown variables are ignored. */
export function validateSupabaseConfig(
  env: Readonly<Record<string, unknown>>,
  options: SupabaseConfigOptions,
): Result<SupabaseConfig, SupabaseConfigError> {
  const issues: ValidationIssue[] = [];
  const u = urlIssue(env[SUPABASE_URL_VAR], options.production);
  if (u) issues.push({ field: SUPABASE_URL_VAR, issue: u });
  const k = keyIssue(env[SUPABASE_KEY_VAR]);
  if (k) issues.push({ field: SUPABASE_KEY_VAR, issue: k });
  if (issues.length > 0) {
    return err({
      ...validation(issues),
      message:
        'Supabase is not configured correctly. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to the project URL and publishable key.',
    });
  }
  return ok({
    url: (env[SUPABASE_URL_VAR] as string).trim(),
    publishableKey: (env[SUPABASE_KEY_VAR] as string).trim(),
  });
}
