/**
 * Build guard CLI. Usage: `npm run check:supabase-env`. Runs before `vite build`.
 * Exits 1 when a secret is in a VITE_ variable or `.env*` file. Passes when nothing is set.
 * Output never contains values.
 */
import process from 'node:process';
import { checkSupabaseEnv } from './lib/supabase-env.ts';
import { formatFinding } from './lib/secrets.ts';

const findings = checkSupabaseEnv(process.cwd(), process.env);
if (findings.length > 0) {
  console.error(`Supabase env guard FAILED: ${String(findings.length)} finding(s).`);
  for (const f of findings) console.error(`  ${formatFinding(f)}`);
  console.error('Only the project URL and publishable key may be set for the frontend build.');
  process.exit(1);
}
console.log('Supabase env guard passed: no secret in VITE_ variables or .env files.');
