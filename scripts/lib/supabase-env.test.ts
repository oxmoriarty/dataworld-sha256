import { afterEach, describe, expect, it } from 'vitest';
import { formatFinding } from './secrets.ts';
import { checkSupabaseEnv, scanEnvVars } from './supabase-env.ts';
import { cleanupFixtures, join, makeFixture } from './testing-utils.ts';

afterEach(cleanupFixtures);

// Synthetic credentials assembled at run time. None is real.
const b64url = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role: string): string =>
  [b64url({ alg: 'HS256' }), b64url({ role, ref: 'synthetic' }), 'c3ludGhldGljc2lnbmF0dXJl'].join(
    '.',
  );
const SECRET = join('sb_', 'secret_', 'Zk3', 'Qw9', 'Lm2', 'Xv8', 'Pr5', 'Tn7', 'Hb4', 'Ya6');
const PUBLISHABLE = join('sb_', 'publishable_', 'Ab3', 'Cd4', 'Ef5', 'Gh6', 'Ij7', 'Kl8');
const KEY = 'VITE_SUPABASE_PUBLISHABLE_KEY';
const URL_VAR = 'VITE_SUPABASE_URL';
const BAD_NAME_A = join('VITE_', 'SERVICE_', 'ROLE_KEY');
const BAD_NAME_B = join('VITE_', 'PRIVATE_', 'THING');

describe('Supabase env guard', () => {
  it('passes when nothing is set', () => {
    expect(checkSupabaseEnv(makeFixture({}), {})).toEqual([]);
  });

  it('passes the publishable key and the project URL', () => {
    const vars = { [KEY]: PUBLISHABLE, [URL_VAR]: 'https://synthetic-ref.supabase.test' };
    expect(scanEnvVars(vars)).toEqual([]);
    expect(scanEnvVars({ [KEY]: fakeJwt('anon') })).toEqual([]);
    const root = makeFixture({
      '.env.local': `${URL_VAR}=https://x.supabase.test\n${KEY}=${PUBLISHABLE}\n`,
    });
    expect(checkSupabaseEnv(root, {})).toEqual([]);
  });

  it('fails on a planted secret key or service-role credential in the environment', () => {
    expect(scanEnvVars({ [KEY]: SECRET }).map((f) => f.rule)).toEqual(['supabase-secret-key']);
    expect(scanEnvVars({ [KEY]: fakeJwt('service_role') }).map((f) => f.rule)).toEqual([
      'service-role-jwt',
    ]);
  });

  it('fails on planted secrets in .env files and rejects unapproved VITE_ names', () => {
    const root = makeFixture({ '.env.production': `${KEY}=${SECRET}\n` });
    expect(checkSupabaseEnv(root, {}).map((f) => f.rule)).toEqual(['supabase-secret-key']);
    const names = scanEnvVars({ [BAD_NAME_A]: 'x' });
    expect(names.map((f) => f.rule)).toEqual(['vite-name']);
  });

  it('never prints detected values', () => {
    const jwt = fakeJwt('service_role');
    const root = makeFixture({ '.env': `${KEY}=${jwt}\n` });
    const findings = [...checkSupabaseEnv(root, { [KEY]: SECRET, [BAD_NAME_B]: SECRET })];
    expect(findings.length).toBeGreaterThan(2);
    const out = findings.map(formatFinding).join('\n');
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain(jwt.split('.')[1] ?? 'x');
  });
});
