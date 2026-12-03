/**
 * CSP compatibility CLI. Usage: `npm run check:csp [-- <dist-dir>]` (default `./dist`) after a
 * production build. Fails when the built HTML has an inline script or style, an inline event
 * handler or a resource from another origin, which the policy in `vercel.json` would block.
 */
import path from 'node:path';
import { checkDistCsp } from './lib/csp-dist.ts';

const dir = path.resolve(process.argv[2] ?? 'dist');
const { findings, files } = checkDistCsp(dir);
if (files === 0) {
  console.error(`CSP check FAILED: no HTML file in ${dir}. Run "npm run build" first.`);
  process.exit(1);
}
if (findings.length > 0) {
  console.error(`CSP check FAILED: ${String(findings.length)} finding(s) in ${dir}.`);
  for (const f of findings) console.error(`  ${f.file}: ${f.problem}`);
  process.exit(1);
}
console.log(`CSP check passed: ${String(files)} HTML file(s), nothing the policy would block.`);
