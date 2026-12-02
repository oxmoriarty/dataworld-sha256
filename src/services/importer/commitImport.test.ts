import { describe, expect, it, vi } from 'vitest';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import type { ImportTable } from '../../core/ingest';
import { err, unavailable } from '../../core/result';
import { commitImport, type ImportRequest } from './commitImport';

const table = (headers: string[], rows: string[][]): ImportTable => ({
  headers,
  rows: rows.map((cells, i) => ({ row: i + 2, cells })),
});

const request = (overrides: Partial<ImportRequest> = {}): ImportRequest =>
  ({
    mode: 'B',
    edges: {
      table: table(['s', 'd'], [['a', 'b']]),
      mapping: {
        source: 0,
        destination: 1,
        sourceType: null,
        destinationType: null,
        sourceName: null,
        destinationName: null,
        type: null,
        id: null,
        attributes: [],
      },
    },
    options: { skipInvalid: false },
    metadata: {
      id: 'w1',
      name: 'W',
      sourceLabel: 'CSV import',
      isSynthetic: false,
      flowTypes: ['goods'],
    },
    ...overrides,
  }) as ImportRequest;

describe('commitImport', () => {
  it('builds the world and stores it with repository-assigned revision and createdAt', async () => {
    const repos = createInMemoryRepositories({ now: () => 1234 });
    const result = await commitImport(repos.worlds, request());
    expect(result.ok).toBe(true);
    const stored = await repos.worlds.getWorld('w1');
    expect(
      stored.ok && [stored.value.revision, stored.value.createdAt, stored.value.entities.length],
    ).toEqual([1, 1234, 2]);
  });

  it('does not call the repository when the build fails', async () => {
    const repos = createInMemoryRepositories();
    const create = vi.spyOn(repos.worlds, 'createWorld');
    const bad = request({
      edges: {
        table: table(['s', 'd'], [['', 'b']]),
        mapping: {
          source: 0,
          destination: 1,
          sourceType: null,
          destinationType: null,
          sourceName: null,
          destinationName: null,
          type: null,
          id: null,
          attributes: [],
        },
      },
    });
    const result = await commitImport(repos.worlds, bad);
    expect(!result.ok && result.error.kind).toBe('build');
    expect(create).not.toHaveBeenCalled();
  });

  it('returns repository errors and thrown failures as repository failures', async () => {
    const repos = createInMemoryRepositories();
    vi.spyOn(repos.worlds, 'createWorld').mockResolvedValueOnce(err(unavailable()));
    const a = await commitImport(repos.worlds, request());
    expect(!a.ok && a.error.kind === 'repository' && a.error.error.kind).toBe('unavailable');
    vi.spyOn(repos.worlds, 'createWorld').mockRejectedValueOnce(new Error('x'));
    const b = await commitImport(repos.worlds, request());
    expect(!b.ok && b.error.kind).toBe('repository');
  });

  it('reports a duplicate id as a conflict', async () => {
    const repos = createInMemoryRepositories();
    await commitImport(repos.worlds, request());
    const again = await commitImport(repos.worlds, request());
    expect(!again.ok && again.error.kind === 'repository' && again.error.error.kind).toBe(
      'conflict',
    );
  });
});
