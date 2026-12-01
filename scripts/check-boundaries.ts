/**
 * Dependency-boundary CLI. Usage: `npm run check:boundaries [-- <root>]`.
 * The same rules run inside vitest (`scripts/boundaries.repo.test.ts`).
 */
import path from 'node:path';
import { checkBoundaries, formatViolation } from './lib/boundaries.ts';

const root = path.resolve(process.argv[2] ?? process.cwd());
const violations = checkBoundaries(root);
if (violations.length > 0) {
  console.error(`Boundary check FAILED: ${String(violations.length)} violation(s).`);
  for (const v of violations) console.error(`  ${formatViolation(v)}`);
  process.exit(1);
}
console.log('Boundary check passed.');
