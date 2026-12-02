/**
 * Chunk separation CLI. Usage: `npm run check:chunks` after `npm run build`.
 * Fails when a public entry chunk reaches a protected chunk (see `lib/chunk-check.ts`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { CHUNK_GRAPH_FILE, checkChunks } from './lib/chunk-check.ts';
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
console.log('Chunk check passed.');
console.log(`  entry closure: ${result.entryClosure.join(', ')}`);
console.log(`  protected chunks (dynamic only): ${result.protectedChunks.join(', ')}`);
