import { afterEach, describe, expect, it } from 'vitest';
import { join } from '../../../scripts/lib/testing-utils';
import {
  createSupabaseClient,
  getSupabaseClient,
  resetSupabaseClientForTests,
  type SupabaseClient,
} from './supabaseClient';
import { validateSupabaseConfig } from './supabaseConfig';

// Synthetic credentials assembled at run time. None is real.
const b64url = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role: string): string =>
  [b64url({ alg: 'HS256' }), b64url({ role, ref: 'synthetic' }), 'c3ludGhldGljc2lnbmF0dXJl'].join(
    '.',
  );
const PUBLISHABLE = join('sb_', 'publishable_', 'Ab3', 'Cd4', 'Ef5', 'Gh6', 'Ij7', 'Kl8');
const SECRET = join('sb_', 'secret_', 'Zk3', 'Qw9', 'Lm2', 'Xv8', 'Pr5', 'Tn7', 'Hb4', 'Ya6');
const URL_OK = 'https://synthetic-ref.supabase.test';
const PROD = { production: true };
const DEV = { production: false };

const env = (url?: string, key?: string): Record<string, unknown> => ({
  VITE_SUPABASE_URL: url,
  VITE_SUPABASE_PUBLISHABLE_KEY: key,
});

function issues(e: Record<string, unknown>, o = PROD): string[] {
  const r = validateSupabaseConfig(e, o);
  return r.ok ? [] : r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

afterEach(resetSupabaseClientForTests);

describe('validateSupabaseConfig', () => {
  it('accepts a valid HTTPS URL with a publishable key or a legacy anon key', () => {
    expect(validateSupabaseConfig(env(URL_OK, PUBLISHABLE), PROD)).toEqual({
      ok: true,
      value: { url: URL_OK, publishableKey: PUBLISHABLE },
    });
    expect(validateSupabaseConfig(env(URL_OK, fakeJwt('anon')), PROD).ok).toBe(true);
  });

  it('allows http only for localhost outside production', () => {
    expect(validateSupabaseConfig(env('http://localhost:54321', PUBLISHABLE), DEV).ok).toBe(true);
    expect(issues(env('http://localhost:54321', PUBLISHABLE))).toEqual([
      'VITE_SUPABASE_URL:insecure',
    ]);
    expect(issues(env('http://example.test', PUBLISHABLE), DEV)).toEqual([
      'VITE_SUPABASE_URL:insecure',
    ]);
  });

  it.each([
    ['missing', undefined, 'missing'],
    ['empty', '  ', 'missing'],
    ['malformed', 'not a url', 'malformed'],
    ['unsupported protocol', 'ftp://x.test', 'unsupported_protocol'],
    ['embedded credentials', 'https://u:p@x.test', 'embedded_credentials'],
    ['path', 'https://x.test/rest/v1', 'unexpected_path'],
    ['production http', 'http://x.test', 'insecure'],
  ])('rejects URL: %s', (_n, url, issue) => {
    expect(issues(env(url, PUBLISHABLE))).toEqual([`VITE_SUPABASE_URL:${issue}`]);
  });

  it.each([
    ['missing', undefined, 'missing'],
    ['empty', '', 'missing'],
    ['whitespace inside', 'sb_publishable_ab cd', 'malformed'],
    ['secret key', SECRET, 'secret_key'],
    ['service-role JWT', fakeJwt('service_role'), 'secret_key'],
    ['undecodable JWT', join('eyJ', 'aaaa.bbbb.cccc'), 'secret_key'],
    ['unknown format', 'abcdef123456', 'unrecognized_format'],
  ])('rejects key: %s', (_n, key, issue) => {
    expect(issues(env(URL_OK, key))).toEqual([`VITE_SUPABASE_PUBLISHABLE_KEY:${issue}`]);
  });

  it('never reveals configuration values in errors', () => {
    const bad = join('http://secret-host.', 'invalid');
    for (const e of [env(bad, SECRET), env(URL_OK, SECRET), env(bad, fakeJwt('service_role'))]) {
      const r = validateSupabaseConfig(e, PROD);
      expect(r.ok).toBe(false);
      const text = JSON.stringify(r);
      for (const v of [bad, SECRET, URL_OK, 'secret-host', fakeJwt('service_role')]) {
        expect(text).not.toContain(v);
      }
      if (!r.ok) expect(r.error.kind).toBe('validation');
    }
  });
});

describe('Supabase client', () => {
  it('is created only when configuration is valid', () => {
    const bad = createSupabaseClient(env(URL_OK, SECRET), PROD);
    expect(bad.ok).toBe(false);
    const good = createSupabaseClient(env(URL_OK, PUBLISHABLE), PROD);
    expect(good.ok).toBe(true);
    if (good.ok) {
      const client: SupabaseClient = good.value;
      expect(typeof client.auth.getSession).toBe('function');
      expect(typeof client.from).toBe('function');
    }
  });

  it('returns one shared instance and does not cache failures', () => {
    expect(getSupabaseClient(env(), PROD).ok).toBe(false);
    const a = getSupabaseClient(env(URL_OK, PUBLISHABLE), PROD);
    const b = getSupabaseClient(env(), PROD);
    expect(a.ok && b.ok && a.value === b.value).toBe(true);
  });
});
