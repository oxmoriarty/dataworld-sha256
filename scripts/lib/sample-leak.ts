/**
 * Sample delivery check (P3.6, design 5.7). The sample CSVs are published as plain files under
 * `samples/` and fetched on demand by protected code. This check fails when sample content is
 * inside any JavaScript file of the build, when a chunk holds a sample data module, or when the
 * service worker precache list names a sample file.
 */
import type { ChunkInfo } from './shell-manifest.ts';

export interface BuiltFile {
  readonly name: string;
  readonly text: string;
}

const toPosix = (p: string): string => p.replaceAll('\\', '/');

/** Distinctive data rows (not the header) from each sample CSV, used as content fingerprints. */
export function sampleFingerprints(csvTexts: readonly string[]): string[] {
  return csvTexts.flatMap((text) =>
    text
      .split('\n')
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => l.length > 20)
      .slice(0, 5),
  );
}

export function checkSampleDelivery(input: {
  chunks: readonly ChunkInfo[];
  scripts: readonly BuiltFile[];
  precacheUrls: readonly string[];
  fingerprints: readonly string[];
}): string[] {
  const problems: string[] = [];
  if (input.fingerprints.length === 0) {
    problems.push('No sample fingerprints. The check would pass vacuously.');
  }
  for (const chunk of input.chunks) {
    const hit = chunk.moduleIds.map(toPosix).find((id) => id.includes('/src/data/sample/'));
    if (hit) problems.push(`Chunk ${chunk.fileName} contains the sample module ${hit}.`);
  }
  for (const file of input.scripts) {
    if (input.fingerprints.some((f) => file.text.includes(f))) {
      problems.push(`${file.name} contains sample CSV content.`);
    }
  }
  for (const url of input.precacheUrls) {
    if (/(^|\/)samples\//.test(url) || /\.csv($|\?)/i.test(url)) {
      problems.push(`The precache list contains ${url}.`);
    }
  }
  return problems;
}
