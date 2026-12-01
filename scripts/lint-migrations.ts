/**
 * Migration lint CLI. Usage: `npm run check:migrations [-- <migrations-dir>]`.
 * Default directory: supabase/migrations. A missing directory passes (no migrations yet).
 */
import path from 'node:path';
import { formatIssue, lintMigrationDirectory } from './lib/migrations.ts';

const dir = path.resolve(process.argv[2] ?? 'supabase/migrations');
const { issues, fileCount, exists } = lintMigrationDirectory(dir);

if (issues.length > 0) {
  console.error(`Migration lint FAILED: ${String(issues.length)} issue(s).`);
  for (const i of issues) console.error(`  ${formatIssue(i)}`);
  process.exit(1);
}
console.log(
  exists
    ? `Migration lint passed: ${String(fileCount)} file(s) checked.`
    : `Migration lint passed: ${path.relative(process.cwd(), dir) || dir} does not exist yet (no migrations).`,
);
