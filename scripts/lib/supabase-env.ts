/**
 * Build-time guard for Supabase configuration (P15.2, R-13.5 AC1 and AC2).
 *
 * Scans the `VITE_*` process environment and `.env*` files read by Vite for secret credentials,
 * reusing the P1.3 rules. It never requires the variables to be present, and findings never
 * include values.
 */
import fs from 'node:fs';
import path from 'node:path';
import { scanText, VITE_ALLOWED_NAMES, type Finding } from './secrets.ts';

const ENV_FILE = /^\.env(?:\..+)?$/;

/** Scans `NAME=value` lines built from the given variables. */
export function scanEnvVars(vars: Readonly<Record<string, string | undefined>>): Finding[] {
  const out: Finding[] = [];
  for (const [name, value] of Object.entries(vars)) {
    if (!name.startsWith('VITE_')) continue;
    if (!VITE_ALLOWED_NAMES.has(name)) {
      out.push({
        file: `env:${name.replace(/[^A-Za-z0-9_]/g, '?')}`,
        line: 0,
        rule: 'vite-name',
        description: 'VITE_ variable is not an approved public variable',
      });
      continue;
    }
    if (value === undefined) continue;
    for (const f of scanText(`${name}=${value}`, `env:${name}`)) out.push({ ...f, line: 0 });
  }
  return out;
}

/** Scans `.env*` files in `root` (the files Vite loads into the bundle) line by line. */
export function scanEnvFiles(root: string): Finding[] {
  const out: Finding[] = [];
  for (const name of fs.readdirSync(root).sort()) {
    if (!ENV_FILE.test(name) || name === '.env.example') continue;
    const full = path.join(root, name);
    if (!fs.statSync(full).isFile()) continue;
    out.push(...scanText(fs.readFileSync(full, 'utf8'), name));
  }
  return out;
}

export function checkSupabaseEnv(
  root: string,
  vars: Readonly<Record<string, string | undefined>>,
): Finding[] {
  return [...scanEnvVars(vars), ...scanEnvFiles(root)];
}
