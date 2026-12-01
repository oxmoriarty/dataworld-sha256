/**
 * Secret scan CLI. Usage: `npm run check:secrets [-- <root>]`.
 * Exits 1 when a possible secret is found. Output never contains matched values.
 */
import path from 'node:path';
import { formatFinding, scanRepository } from './lib/secrets.ts';

const root = path.resolve(process.argv[2] ?? process.cwd());
const { findings, filesScanned } = scanRepository(root);

if (findings.length > 0) {
  console.error(`Secret scan FAILED: ${String(findings.length)} possible secret(s) found.`);
  for (const f of findings) console.error(`  ${formatFinding(f)}`);
  console.error('Remove the value, rotate it if it was ever real, and use a placeholder instead.');
  process.exit(1);
}
console.log(`Secret scan passed: ${String(filesScanned)} files scanned, no findings.`);
