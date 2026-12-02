import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseCsvText } from '../../adapters/csv/parseCsv';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { createAttributes, serializeWorld } from '../../core/model';
import type { Entity, Relationship, World } from '../../core/model';
import { err, unavailable } from '../../core/result';
import type { WorldRepository } from '../repositories';
import {
  loadSample,
  SAMPLE_SOURCE_LABEL,
  SAMPLE_WORLD_NAME,
  type SampleFetch,
  type SampleParse,
} from './loadSample';

const read = (name: string): string =>
  readFileSync(new URL(`../../data/sample/${name}.csv`, import.meta.url), 'utf8');

const files: Record<string, string> = {
  '/samples/entities.csv': read('entities'),
  '/samples/relationships.csv': read('relationships'),
};

const serve =
  (overrides: Record<string, string> = {}): SampleFetch =>
  (url) => {
    const body = overrides[url] ?? files[url];
    return Promise.resolve(
      body === undefined
        ? { ok: false, status: 404, text: () => Promise.resolve('') }
        : { ok: true, status: 200, text: () => Promise.resolve(body) },
    );
  };

const parseFile: SampleParse = async (file, options) =>
  parseCsvText(await file.text(), { ...options });

const slug = (label: string): string => label.toLowerCase().replace(/\s+/g, '_');
const rows = (name: string): string[][] =>
  (files[`/samples/${name}.csv`] ?? '')
    .split('\n')
    .filter((l) => l.length > 0)
    .slice(1)
    .map((r) => r.split(','));

/** The sample World as sample.test.ts and buildWorld.test.ts hand-build it. */
function expectedWorld(id: string): World {
  const entities: Entity[] = rows('entities').map((r) => ({
    key: r[0] ?? '',
    type: slug(r[1] ?? ''),
    typeLabel: r[1] ?? '',
    name: r[2] ?? '',
    description: r[3] ?? '',
    attributes: createAttributes({ data_label: r[4] ?? '' }),
  }));
  const relationships: Relationship[] = rows('relationships').map((r) => ({
    key: r[3] ?? '',
    type: slug(r[2] ?? ''),
    typeLabel: r[2] ?? '',
    source: r[0] ?? '',
    destination: r[1] ?? '',
    attributes: createAttributes({ data_label: r[4] ?? '' }),
  }));
  return {
    id,
    name: SAMPLE_WORLD_NAME,
    description: 'Synthetic demo data. Fictional entities, not real operations.',
    sourceLabel: SAMPLE_SOURCE_LABEL,
    isSynthetic: true,
    schemaVersion: 1,
    flowTypes: ['supplies', 'manufactures', 'assembles', 'stores', 'distributes', 'delivers'],
    entities,
    relationships,
    createdAt: 0,
    revision: 1,
  };
}

const run = (
  repository: WorldRepository,
  extra: { fetchFile?: SampleFetch; parse?: SampleParse } = {},
) =>
  loadSample({
    repository,
    parseFile: extra.parse ?? parseFile,
    fetchFile: extra.fetchFile ?? serve(),
    baseUrl: '/',
    newId: () => 'w-sample',
  });

describe('loadSample', () => {
  it('creates a synthetic world equal to the hand-built sample World', async () => {
    const { worlds } = createInMemoryRepositories();
    const result = await run(worlds);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const world = result.value;
    expect(world.isSynthetic).toBe(true);
    expect(world.sourceLabel).toBe(SAMPLE_SOURCE_LABEL);
    expect(world.name).toContain('Synthetic demo data');
    expect(serializeWorld({ ...world, createdAt: 0, revision: 1 })).toBe(
      serializeWorld(expectedWorld('w-sample')),
    );
    const listed = await worlds.listWorlds();
    expect(listed.ok && listed.value).toHaveLength(1);
  });

  it('requests the two files under the base path', async () => {
    const { worlds } = createInMemoryRepositories();
    const fetchFile = vi.fn(
      serve({
        '/app/samples/entities.csv': files['/samples/entities.csv'] ?? '',
        '/app/samples/relationships.csv': files['/samples/relationships.csv'] ?? '',
      }),
    );
    const result = await loadSample({
      repository: worlds,
      parseFile,
      fetchFile,
      baseUrl: '/app/',
      newId: () => 'w1',
    });
    expect(result.ok).toBe(true);
    expect(fetchFile.mock.calls.map((c) => c[0])).toEqual([
      '/app/samples/entities.csv',
      '/app/samples/relationships.csv',
    ]);
  });

  it('uses the injected parser for both files (the importer parse path)', async () => {
    const { worlds } = createInMemoryRepositories();
    const parse = vi.fn(parseFile);
    await run(worlds, { parse });
    expect(parse).toHaveBeenCalledTimes(2);
    expect(parse.mock.calls[0]?.[1]).toEqual({ header: true, delimiter: ',' });
  });

  it('rejects content that fails import validation and stores nothing', async () => {
    const { worlds } = createInMemoryRepositories();
    const bad = 'id,type,name,description,data_label\nx,Supplier,A,d,l\nx,Supplier,B,d,l\n';
    const result = await run(worlds, { fetchFile: serve({ '/samples/entities.csv': bad }) });
    expect(result.ok).toBe(false);
    const listed = await worlds.listWorlds();
    expect(listed.ok && listed.value).toHaveLength(0);
  });

  it('rejects files without the expected columns', async () => {
    const { worlds } = createInMemoryRepositories();
    const result = await run(worlds, {
      fetchFile: serve({ '/samples/entities.csv': 'a,b\n1,2\n' }),
    });
    expect(result.ok).toBe(false);
  });

  it('fails on a missing file, an HTML fallback and a network error', async () => {
    const { worlds } = createInMemoryRepositories();
    const missing = await run(worlds, {
      fetchFile: () => Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve('') }),
    });
    expect(missing.ok).toBe(false);
    const html = await run(worlds, {
      fetchFile: serve({ '/samples/relationships.csv': '<!doctype html><html></html>' }),
    });
    expect(html.ok).toBe(false);
    const offline = await run(worlds, { fetchFile: () => Promise.reject(new Error('offline')) });
    expect(offline.ok).toBe(false);
    const listed = await worlds.listWorlds();
    expect(listed.ok && listed.value).toHaveLength(0);
  });

  it('reports a repository failure', async () => {
    const { worlds } = createInMemoryRepositories();
    const failing: WorldRepository = {
      ...worlds,
      createWorld: () => Promise.resolve(err(unavailable())),
    };
    const result = await run(failing);
    expect(result.ok).toBe(false);
  });
});
