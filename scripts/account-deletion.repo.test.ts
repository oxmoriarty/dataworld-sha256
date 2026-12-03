/**
 * Repository rule: there is no account deletion control, call or function (D2, R-19.8 AC1, R-13.8
 * AC4). The Supabase Auth account is removed only by the administrator (design 12.9). This scans
 * `src/` (including test support, excluding test files) and the project layout for anything that
 * could delete an account, and checks the scanner against samples so it cannot silently go blind.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');

interface Rule {
  readonly name: string;
  readonly pattern: RegExp;
}

/** Client calls and database or function names that could remove or admin an Auth user. */
const CALL_RULES: readonly Rule[] = [
  {
    name: 'auth admin API',
    pattern: /\bauth\s*\.\s*admin\b|\.admin\s*\.\s*(deleteUser|listUsers)/,
  },
  { name: 'deleteUser call', pattern: /\bdeleteUser\b/i },
  { name: 'delete_user function', pattern: /\bdelete[_-]?(user|account|me)\b/i },
  { name: 'rpc call', pattern: /\.rpc\s*\(/ },
  { name: 'Edge or Cloud Function call', pattern: /\bfunctions\s*\.\s*invoke\b|\/functions\/v1\b/ },
  {
    name: 'auth schema or users table access',
    pattern: /schema\(\s*['"]auth['"]\s*\)|from\(\s*['"]users['"]\s*\)/,
  },
  { name: 'secret or service-role key', pattern: /service[_-]?role|SUPABASE_SECRET/i },
];

/** UI text that offers account deletion. A negated mention such as "does not remove your account" is allowed. */
const TEXT_RULES: readonly Rule[] = [
  {
    name: 'delete account text',
    pattern: /\b(delete|deactivate|close|cancel)\s+(my\s+|your\s+|the\s+)?account\b/i,
  },
  {
    name: 'remove account text',
    pattern: /(?<!\bnot\s)\b(remove|erase)s?\s+(my\s+|your\s+|the\s+)?account\b/i,
  },
  {
    name: 'account deleted text',
    pattern: /\baccount\s+(will\s+be\s+|is\s+|was\s+)(deleted|erased)\b/i,
  },
];

export function findViolations(text: string): string[] {
  return [...CALL_RULES, ...TEXT_RULES].filter((r) => r.pattern.test(text)).map((r) => r.name);
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|bench)\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('no account deletion in the application (D2, R-19.8 AC1)', () => {
  it('finds no account-deletion call, function or text in src/', () => {
    const found: string[] = [];
    for (const file of sourceFiles(path.join(root, 'src'))) {
      const text = fs.readFileSync(file, 'utf8');
      for (const v of findViolations(text)) {
        found.push(`${path.relative(root, file)}: ${v}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('has no Edge Function or Cloud Function directory', () => {
    expect(fs.existsSync(path.join(root, 'supabase', 'functions'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'functions'))).toBe(false);
  });

  it('recognises the shapes it is meant to catch', () => {
    const bad = [
      'await supabase.auth.admin.deleteUser(id)',
      'client.auth.admin.listUsers()',
      "await client.rpc('delete_user')",
      "supabase.functions.invoke('remove-me')",
      "from('users').delete()",
      '<button>Delete account</button>',
      'Delete my account',
      'This will remove your account and all data.',
      'Your account will be deleted.',
      'const key = process.env.SUPABASE_SERVICE_ROLE_KEY',
    ];
    for (const sample of bad) expect(findViolations(sample), sample).not.toEqual([]);
  });

  it('allows the wording that says data deletion leaves the account alone', () => {
    const fine = [
      'Your account is unaffected. Only application data is deleted.',
      'Deleting your application data does not remove your account.',
      'Removing your account is handled by the administrator.',
      'Contact the administrator to have your account removed.',
      'Delete all my data',
    ];
    for (const sample of fine) expect(findViolations(sample), sample).toEqual([]);
  });
});
