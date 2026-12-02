/**
 * Chunk separation CLI. Usage: `npm run check:chunks` after `npm run build`.
 * Fails when a public entry chunk reaches a protected chunk (see `lib/chunk-check.ts`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { CHUNK_GRAPH_FILE, checkChunks } from './lib/chunk-check.ts';
import { checkSampleDelivery, sampleFingerprints } from './lib/sample-leak.ts';
import type { ChunkInfo } from './lib/shell-manifest.ts';

const file = path.resolve(CHUNK_GRAPH_FILE);
if (!fs.existsSync(file)) {
  console.error(`Chunk check FAILED: ${CHUNK_GRAPH_FILE} not found. Run "npm run build" first.`);
  process.exit(1);
}
const chunks = JSON.parse(fs.readFileSync(file, 'utf8')) as ChunkInfo[];
const missing = chunks.filter((c) => !fs.existsSync(path.resolve('dist', c.fileName)));
if (missing.length > 0) {
  console.error(
    `Chunk check FAILED: the recorded graph does not match dist/ (missing ${missing[0]?.fileName ?? ''}). Rebuild.`,
  );
  process.exit(1);
}
const result = checkChunks(chunks);
if (result.problems.length > 0) {
  console.error(`Chunk check FAILED: ${String(result.problems.length)} problem(s).`);
  for (const p of result.problems) console.error(`  ${p}`);
  process.exit(1);
}

// Sample CSVs are plain files under samples/, never in a script or in the precache list.
const jsFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(full) : e.name.endsWith('.js') ? [full] : [];
  });
const swSource = fs.readFileSync(path.resolve('dist', 'sw.js'), 'utf8');
const manifest = /\[\{"revision":.*?\}\]/s.exec(swSource);
const sampleProblems = checkSampleDelivery({
  chunks,
  scripts: jsFiles(path.resolve('dist')).map((f) => ({
    name: path.relative('dist', f),
    text: fs.readFileSync(f, 'utf8'),
  })),
  precacheUrls: manifest ? (JSON.parse(manifest[0]) as { url: string }[]).map((e) => e.url) : [],
  fingerprints: sampleFingerprints(
    ['entities', 'relationships'].map((n) =>
      fs.readFileSync(path.resolve('src/data/sample', `${n}.csv`), 'utf8'),
    ),
  ),
});
for (const name of ['entities.csv', 'relationships.csv']) {
  if (!fs.existsSync(path.resolve('dist/samples', name))) {
    sampleProblems.push(`dist/samples/${name} is missing.`);
  }
}
if (!manifest) sampleProblems.push('The precache manifest was not found in dist/sw.js.');
if (sampleProblems.length > 0) {
  console.error(`Sample delivery check FAILED: ${String(sampleProblems.length)} problem(s).`);
  for (const p of sampleProblems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('Chunk check passed.');
console.log(`  entry closure: ${result.entryClosure.join(', ')}`);
console.log(`  protected chunks (dynamic only): ${result.protectedChunks.join(', ')}`);
