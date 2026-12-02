/**
 * Migration lint CLI. Usage: `npm run check:migrations [-- <migrations-dir>]`.
 * Default directory: supabase/migrations. A missing directory passes (no migrations yet).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatIssue,
  lintMigrationDirectory,
  lintMigrationsDoc,
  type MigrationIssue,
} from './lib/migrations.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.argv[2] ?? path.join(repoRoot, 'supabase/migrations'));
const { issues: dirIssues, fileCount, exists } = lintMigrationDirectory(dir);

// With the default directory, docs/migrations.md must hold placeholders only (R-14.6 AC4).
// The doc is resolved from this script's location, not the working directory. It is required
// whenever the default directory is linted, so a missing doc fails instead of being skipped.
const docPath = path.join(repoRoot, 'docs/migrations.md');
const docIssues: MigrationIssue[] = [];
if (process.argv[2] === undefined) {
  if (fs.existsSync(docPath)) {
    docIssues.push(...lintMigrationsDoc('docs/migrations.md', fs.readFileSync(docPath, 'utf8')));
  } else {
    docIssues.push({
      file: 'docs/migrations.md',
      line: 1,
      rule: 'doc-placeholder',
      message: 'docs/migrations.md is missing. It is required when linting the default directory.',
    });
  }
}
const issues = [...dirIssues, ...docIssues];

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
