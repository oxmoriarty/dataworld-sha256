import { describe, expect, it } from 'vitest';
import { checkSampleDelivery, sampleFingerprints } from './sample-leak.ts';
import type { ChunkInfo } from './shell-manifest.ts';

const CSV = 'id,name\nrm-01,Alpha Ore Supplier One,x\nrm-02,Beta Ore Supplier Two,x\n';
const fingerprints = sampleFingerprints([CSV]);
const chunk = (moduleIds: string[]): ChunkInfo => ({
  fileName: 'assets/a.js',
  isEntry: true,
  isDynamicEntry: false,
  facadeModuleId: null,
  moduleIds,
  imports: [],
  dynamicImports: [],
  css: [],
});
const clean = {
  chunks: [chunk(['/r/src/main.tsx'])],
  scripts: [{ name: 'assets/a.js', text: 'console.log(1)' }],
  precacheUrls: ['index.html', 'assets/a.js'],
  fingerprints,
};

describe('checkSampleDelivery', () => {
  it('has fingerprints and passes a clean build', () => {
    expect(fingerprints.length).toBe(2);
    expect(checkSampleDelivery(clean)).toEqual([]);
  });

  it('fails without fingerprints', () => {
    expect(checkSampleDelivery({ ...clean, fingerprints: [] })).toHaveLength(1);
  });

  it('fails when a script carries sample content', () => {
    const scripts = [{ name: 'assets/a.js', text: `x="${fingerprints[0] ?? ''}"` }];
    expect(checkSampleDelivery({ ...clean, scripts })).toEqual([
      'assets/a.js contains sample CSV content.',
    ]);
  });

  it('fails when a chunk holds a sample data module', () => {
    const chunks = [chunk(['/r/src/data/sample/entities.csv?url'])];
    expect(checkSampleDelivery({ ...clean, chunks })).toHaveLength(1);
  });

  it('fails when the precache list names a sample file', () => {
    expect(checkSampleDelivery({ ...clean, precacheUrls: ['samples/entities.csv'] })).toHaveLength(
      1,
    );
    expect(checkSampleDelivery({ ...clean, precacheUrls: ['assets/x.csv'] })).toHaveLength(1);
  });
});
