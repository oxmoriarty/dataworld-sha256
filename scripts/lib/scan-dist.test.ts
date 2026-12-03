import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatFinding, scanDist } from './scan-dist.ts';
import { cleanupFixtures, join, makeFixture } from './testing-utils.ts';

afterEach(cleanupFixtures);

// Every credential below is synthetic and assembled at run time, so this file itself never
// contains a secret-shaped literal.
const SECRET_KEY = join('sb_', 'secret_', 'Zk3', 'Qw9', 'Lm2', 'Xv8', 'Pr5', 'Tn7', 'Hb4', 'Ya6');
const SMTP_VALUE = join('abcd', 'efgh', 'ijkl', 'mnop');
const SMTP_KEY = join('smtp', '_pass', 'word');
const PEM = join('-----BEGIN ', 'PRIVATE KEY-----');
const OPENSSH = join('-----BEGIN OPENSSH ', 'PRIVATE KEY-----');
const SECRET_VITE = join('VITE_', 'SERVICE_ROLE_', 'KEY');

const CLEAN = { 'index.html': '<html></html>', 'assets/app.js': 'console.log(1);' };

function rules(files: Record<string, string>): string[] {
  const { findings } = scanDist(makeFixture(files));
  return [...new Set(findings.map((f) => f.rule))].sort();
}

describe('clean output', () => {
  it('passes a clean fixture', () => {
    const r = scanDist(makeFixture(CLEAN));
    expect(r.findings).toEqual([]);
    expect(r.filesScanned).toBe(2);
  });

  it('accepts all four approved VITE_ names', () => {
    const text = [
      'VITE_SUPABASE_URL',
      'VITE_SUPABASE_PUBLISHABLE_KEY',
      'VITE_REGISTRY_ADDRESS',
      'VITE_BASE_RPC_URL',
    ].join(';');
    expect(rules({ ...CLEAN, 'assets/c.js': text })).toEqual([]);
  });
});

describe('missing or empty output', () => {
  it('fails when the directory is missing', () => {
    const root = makeFixture({});
    const r = scanDist(path.join(root, 'nope'));
    expect(r.findings.map((f) => f.rule)).toEqual(['dist-missing']);
  });

  it('fails when the path is a file', () => {
    const root = makeFixture({ 'f.txt': 'x' });
    expect(scanDist(path.join(root, 'f.txt')).findings[0]?.rule).toBe('dist-missing');
  });

  it('fails when the directory is empty', () => {
    const root = makeFixture({});
    expect(scanDist(root).findings.map((f) => f.rule)).toEqual(['dist-empty']);
  });
});

describe('each prohibited category is detected on its own', () => {
  it.each([
    ['P1.3 secret pattern', { 'assets/a.js': `var k="${SECRET_KEY}";` }, 'supabase-secret-key'],
    [
      'SMTP credential',
      { 'assets/a.js': `var c={${SMTP_KEY}:"${SMTP_VALUE}"};` },
      'smtp-credential',
    ],
    ['private key block', { 'assets/a.js': `var k="${OPENSSH}";` }, 'private-key-block'],
    ['unapproved VITE_ name', { 'assets/a.js': 'var a="VITE_SOMETHING_ELSE";' }, 'vite-name'],
    [
      'the removed VITE_CLOUD_WORLDS switch',
      { 'assets/a.js': 'var a="VITE_CLOUD_WORLDS";' },
      'vite-name',
    ],
    ['the e2e cloud hook', { 'assets/a.js': 'window.__DW_E2E_CLOUD__=1' }, 'e2e-hook'],
    ['secret-looking VITE_ name', { 'assets/a.js': `var a="${SECRET_VITE}";` }, 'vite-name'],
    ['src/testing file', { 'src/testing/helper.js': 'x' }, 'testing-path'],
    [
      'src/testing reference',
      { 'assets/a.js': 'import "/src/testing/helper.ts";' },
      'testing-code',
    ],
    [
      'graph benchmark fixture marker',
      { 'assets/a.js': 'x="dataworld-graph-fixture";' },
      'e2e-hook',
    ],
    ['e2e hook name', { 'assets/a.js': 'window.__DW_E2E_AUTH__=1;' }, 'e2e-hook'],
    ['auth test double', { 'assets/a.js': 'class FakeAuthService{}' }, 'e2e-hook'],
    ['supabase directory', { 'supabase/config.toml': 'x' }, 'prohibited-path'],
    ['supabase named file', { 'supabase-schema.txt': 'x' }, 'prohibited-path'],
    ['sql file', { 'assets/0001_init.sql': 'x' }, 'prohibited-path'],
    ['docs directory', { 'docs/readme.md': 'x' }, 'prohibited-path'],
    ['.env file', { '.env': 'A=1' }, 'env-file'],
    ['.env.example file', { '.env.example': 'A=1' }, 'env-file'],
    ['.env.production file', { 'assets/.env.production': 'A=1' }, 'env-file'],
    ['source map file', { 'assets/a.js.map': '{}' }, 'source-map'],
    [
      'sourceMappingURL comment',
      { 'assets/a.js': '//# sourceMappingURL=a.js.map' },
      'source-map-comment',
    ],
  ])('%s', (_name, files, rule) => {
    expect(rules({ ...CLEAN, ...files })).toContain(rule);
  });

  it('reports only the planted category for each negative case', () => {
    expect(rules({ ...CLEAN, '.env': 'A=1' })).toEqual(['env-file']);
    expect(rules({ ...CLEAN, 'a.map': '{}' })).toEqual(['source-map']);
    expect(rules({ ...CLEAN, 'docs/a.txt': 'x' })).toEqual(['prohibited-path']);
  });

  it('detects a nested prohibited file', () => {
    const { findings } = scanDist(makeFixture({ ...CLEAN, 'a/b/c/d.js.map': '{}' }));
    expect(findings.map((f) => f.file)).toContain('a/b/c/d.js.map');
  });

  it('reports a symbolic link and does not follow it', () => {
    const root = makeFixture(CLEAN);
    fs.symlinkSync(path.dirname(root), path.join(root, 'link'));
    expect(scanDist(root).findings.map((f) => f.rule)).toEqual(['symlink']);
  });
});

describe('minified bundles', () => {
  const filler = 'var a=1;'.repeat(5000);

  it('finds a secret in a single line longer than 20000 characters', () => {
    const line = `${filler}var k="${SECRET_KEY}";${filler}`;
    expect(line.length).toBeGreaterThan(20_000);
    expect(rules({ ...CLEAN, 'assets/min.js': line })).toContain('supabase-secret-key');
  });

  it('finds an unapproved VITE_ name and a key block in a long line', () => {
    const line = `${filler}x="VITE_OTHER";y="${PEM}";${filler}`;
    expect(rules({ ...CLEAN, 'assets/min.js': line })).toEqual(['private-key-block', 'vite-name']);
  });
});

describe('output never contains values', () => {
  it('does not print planted values', () => {
    const root = makeFixture({
      ...CLEAN,
      'assets/a.js': `var k="${SECRET_KEY}";var c={${SMTP_KEY}:"${SMTP_VALUE}"};var v="${SECRET_VITE}";`,
      'assets/b.js': PEM,
    });
    const { findings } = scanDist(root);
    expect(findings.length).toBeGreaterThan(0);
    const out = findings.map(formatFinding).join('\n');
    for (const secret of [SECRET_KEY, SMTP_VALUE, SECRET_VITE, PEM]) {
      expect(out).not.toContain(secret);
    }
  });
});

describe('CLI', () => {
  const cli = path.resolve(import.meta.dirname, '..', 'scan-dist.ts');
  const run = (dir: string): { status: number | null; out: string } => {
    const r = spawnSync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', cli, dir],
      { encoding: 'utf8' },
    );
    return { status: r.status, out: r.stdout + r.stderr };
  };

  it('exits 0 on a clean directory', () => {
    expect(run(makeFixture(CLEAN)).status).toBe(0);
  });

  it('exits 1 on a finding without printing the value', () => {
    const r = run(makeFixture({ ...CLEAN, 'assets/a.js': `var k="${SECRET_KEY}";` }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('supabase-secret-key');
    expect(r.out).not.toContain(SECRET_KEY);
  });

  it('exits 1 on a missing directory', () => {
    const root = makeFixture({});
    expect(run(path.join(root, 'missing')).status).toBe(1);
  });
});
