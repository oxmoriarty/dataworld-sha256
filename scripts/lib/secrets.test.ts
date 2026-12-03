import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envFileFinding, formatFinding, scanRepository, scanText } from './secrets.ts';
import { cleanupFixtures, join, makeFixture } from './testing-utils.ts';

afterEach(cleanupFixtures);

// Every credential below is synthetic and assembled at run time, so this file itself never
// contains a secret-shaped literal.
const b64url = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role: string): string =>
  [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    b64url({ iss: 'supabase', role, ref: 'syntheticref' }),
    'c3ludGhldGljc2lnbmF0dXJlMTIzNDU2',
  ].join('.');

const SMTP_VALUE = join('abcd', ' efgh', ' ijkl', ' mnop');
const SECRET_KEY = join('sb_', 'secret_', 'Zk3', 'Qw9', 'Lm2', 'Xv8', 'Pr5', 'Tn7', 'Hb4', 'Ya6');
const WORDS = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima'
  .split(' ')
  .join(' ');

function rulesFor(text: string): string[] {
  return scanText(text, 'x.ts').map((f) => f.rule);
}

describe('detects each prohibited secret shape', () => {
  it.each([
    ['supabase secret key', `const k = "${SECRET_KEY}";`, 'supabase-secret-key'],
    ['service-role JWT', `const t = '${fakeJwt('service_role')}';`, 'service-role-jwt'],
    [
      'undecodable JWT-shaped token',
      `t=${join('eyJ', 'aaaaaaaaaa')}.${join('eyJ', 'bbbbbbbbbb')}.cccccccccc`,
      'service-role-jwt',
    ],
    ['PEM private key', join('-----BEGIN ', 'PRIVATE KEY-----'), 'private-key-block'],
    ['RSA private key', join('-----BEGIN RSA ', 'PRIVATE KEY-----'), 'private-key-block'],
    ['OpenSSH private key', join('-----BEGIN OPENSSH ', 'PRIVATE KEY-----'), 'private-key-block'],
    ['wallet private key', `PRIVATE_KEY=0x${'ab12'.repeat(16)}`, 'wallet-private-key'],
    ['mnemonic assignment', `const mnemonic = "${WORDS}";`, 'wallet-mnemonic'],
    ['seed phrase env', `SEED_PHRASE="${WORDS}"`, 'wallet-mnemonic'],
    ['smtp_pass key', `smtp_pass: "${SMTP_VALUE}"`, 'smtp-credential'],
    ['SMTP_PASSWORD dotenv', `${join('SMTP_', 'PASSWORD')}=${SMTP_VALUE}`, 'smtp-credential'],
    ['SMTP_PASSWORD quoted', `${join('SMTP_', 'PASSWORD')}="hunter2hunter2"`, 'smtp-credential'],
    ['app password assignment', `app_password = '${SMTP_VALUE}'`, 'smtp-credential'],
    ['google app password', `GOOGLE_APP_PASSWORD=${SMTP_VALUE}`, 'smtp-credential'],
    ['VITE secret by name', `VITE_SERVICE_ROLE_KEY=whatever`, 'vite-secret'],
    ['VITE secret by reference', `const k = import.meta.env.VITE_SMTP_PASSWORD;`, 'vite-secret'],
    ['VITE private key name', `VITE_WALLET_PRIVATE_KEY=1`, 'vite-secret'],
  ])('%s', (_name, text, rule) => {
    expect(rulesFor(text)).toContain(rule);
  });

  it('reports the right line number', () => {
    const f = scanText(`line one\nline two\nsmtp_pass=${SMTP_VALUE}\n`, 'a.env');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ file: 'a.env', line: 3, rule: 'smtp-credential' });
  });
});

describe('does not flag public configuration or placeholders', () => {
  it.each([
    'VITE_SUPABASE_URL=https://abcdefgh.supabase.co',
    'VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_AbCdEf123456',
    'VITE_REGISTRY_ADDRESS=0x0000000000000000000000000000000000000000',
    'VITE_BASE_RPC_URL=https://sepolia.base.org',
    `const a = '${fakeJwt('anon')}';`,
    'smtp_pass=<app-password>',
    'SMTP_PASSWORD=${SMTP_PASSWORD}',
    'SMTP_PASSWORD=',
    'SMTP_PASSWORD=xxxxxxxx',
    'app_password: your-app-password',
    'smtpPass: string;',
    'const smtp_pass = readFromVault();',
    'SMTP_PASSWORD=process.env.X',
    `${join('sb_', 'secret_')}<placeholder>`,
    `${join('sb_', 'secret_')}xxxxxxxxxxxxxxxxxxxx`,
    'PRIVATE_KEY=0xYOUR_KEY_HERE',
    'mnemonic: string;',
    'const mnemonic = "too few words";',
    'The app never asks for a seed phrase or private key.',
    'VITE_APP_TITLE=Data World',
    'const passthrough = 1; VITE_PASSTHROUGH=1',
  ])('%s', (line) => {
    expect(rulesFor(line)).toEqual([]);
  });
});

describe('output safety', () => {
  it('never prints the matched value', () => {
    const text = [
      `k = "${SECRET_KEY}"`,
      `smtp_pass=${SMTP_VALUE}`,
      `t = '${fakeJwt('service_role')}'`,
      `mnemonic = "${WORDS}"`,
      `PRIVATE_KEY=0x${'ab12'.repeat(16)}`,
    ].join('\n');
    const findings = scanText(text, 'f.ts');
    expect(findings.length).toBeGreaterThanOrEqual(5);
    const printed = findings.map(formatFinding).join('\n');
    for (const secret of [
      SECRET_KEY,
      SMTP_VALUE,
      fakeJwt('service_role'),
      WORDS,
      'ab12ab12',
      'efgh',
      'hunter',
    ]) {
      expect(printed).not.toContain(secret);
    }
  });
});

describe('repository scan', () => {
  it('flags a planted SMTP password-like value in a source file and an env file', () => {
    const root = makeFixture({
      'src/config.ts': `export const smtp_pass = "${SMTP_VALUE}";\n`,
      'src/ok.ts': 'export const fine = 1;\n',
      '.env.production': 'X=1\n',
      '.env.example': 'SMTP_PASSWORD=<app-password>\n',
    });
    const { findings } = scanRepository(root);
    expect(findings.map((f) => `${f.file}:${String(f.line)}:${f.rule}`).sort()).toEqual([
      '.env.production:0:env-file',
      'src/config.ts:1:smtp-credential',
    ]);
  });

  it('skips node_modules, dist and the lock file but scans everything else', () => {
    const root = makeFixture({
      'node_modules/x/index.js': `smtp_pass="${SMTP_VALUE}"\n`,
      'dist/a.js': `smtp_pass="${SMTP_VALUE}"\n`,
      'package-lock.json': `{"smtp_pass": "${SMTP_VALUE}"}\n`,
      'docs/notes.md': `smtp_pass: "${SMTP_VALUE}"\n`,
    });
    expect(scanRepository(root).findings.map((f) => f.file)).toEqual(['docs/notes.md']);
  });

  it('passes on this repository', () => {
    const { findings, filesScanned } = scanRepository(path.resolve(import.meta.dirname, '../..'));
    expect(filesScanned).toBeGreaterThan(20);
    expect(findings.map(formatFinding)).toEqual([]);
  });
});

describe('env file rule', () => {
  it.each(['.env', '.env.local', '.env.production', 'app/.env.staging'])('flags %s', (p) => {
    expect(envFileFinding(p)?.rule).toBe('env-file');
  });
  it.each(['.env.example', 'src/environment.ts', 'envfile.md'])('allows %s', (p) => {
    expect(envFileFinding(p)).toBeNull();
  });
});

describe('.gitignore protects environment files', () => {
  const gitignore = fs.readFileSync(path.resolve(import.meta.dirname, '../../.gitignore'), 'utf8');
  it('contains the .env* rule and the explicit .env.example exception', () => {
    const lines = gitignore.split('\n').map((l) => l.trim());
    expect(lines).toContain('.env*');
    expect(lines).toContain('!.env.example');
    expect(lines.indexOf('!.env.example')).toBeGreaterThan(lines.indexOf('.env*'));
  });
});
