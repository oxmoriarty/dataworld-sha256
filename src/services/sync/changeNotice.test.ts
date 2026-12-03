import { describe, expect, it, vi } from 'vitest';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { makeWorld } from '../../testing/repository-contract';
import { WRITE_METHODS, withChangeNotice } from './changeNotice';

const READ_METHODS = new Set([
  'getWorld',
  'listWorlds',
  'getScenario',
  'listScenarios',
  'getResult',
  'listResults',
  'getReport',
  'listReports',
  'getLayout',
  'getEvent',
  'listEvents',
]);

describe('change notice', () => {
  it('lists every write method, and every other method is a read', () => {
    const repositories = createInMemoryRepositories();
    for (const [name, repository] of Object.entries(repositories) as [
      keyof typeof WRITE_METHODS,
      Record<string, unknown>,
    ][]) {
      const writes = new Set<string>(WRITE_METHODS[name]);
      for (const method of Object.keys(repository)) {
        expect(
          writes.has(method) || READ_METHODS.has(method),
          `${name}.${method} is neither a listed write nor a known read`,
        ).toBe(true);
      }
      for (const method of writes) expect(Object.keys(repository)).toContain(method);
    }
  });

  it('tells the listener after a successful write and not after a failed one or a read', async () => {
    const changed = vi.fn();
    const repositories = withChangeNotice(createInMemoryRepositories(), changed);
    await repositories.worlds.listWorlds();
    expect(changed).not.toHaveBeenCalled();
    expect((await repositories.worlds.deleteWorld('missing')).ok).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    expect((await repositories.worlds.createWorld(makeWorld())).ok).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
