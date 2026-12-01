/**
 * Production output scan CLI. Usage: `npm run scan:dist [-- <dist-dir>]` (default `./dist`).
 * Exits 1 on any finding or a missing directory. Output never contains matched values.
 */
import path from 'node:path';
import { formatFinding, scanDist } from './lib/scan-dist.ts';

const dir = path.resolve(process.argv[2] ?? 'dist');
const { findings, filesScanned } = scanDist(dir);

if (findings.length > 0) {
  console.error(`Public asset scan FAILED: ${String(findings.length)} finding(s) in ${dir}.`);
  for (const f of findings) console.error(`  ${formatFinding(f)}`);
  console.error('Remove the file or value from the production build. Values are never printed.');
  process.exit(1);
}
console.log(`Public asset scan passed: ${String(filesScanned)} files scanned, no findings.`);
