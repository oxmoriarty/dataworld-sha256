// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewWorld, World } from '../../core/model/types';
import { SAMPLE_SOURCE_LABEL } from '../../services/importer/loadSample';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  createWorldStore,
  sessionActions,
  summarizeWorld,
  useProtectedStores,
  worldActions,
  type ProtectedStores,
} from '../../state';
import DashboardView from '../protected/Dashboard';
import ExplorerView from '../protected/Explorer';
import { Header } from '../shell/Header';
import { LOCATION_LABEL } from './LocationBadge';
import { locationOfNewWorld } from './worldLocation';

// The Explorer canvas (@xyflow/react) needs these browser APIs, which jsdom lacks.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.stubGlobal(
    'DOMMatrix',
    class {
      m22 = 1;
    },
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const base: NewWorld = {
  id: 'w1',
  name: 'Alpha world',
  sourceLabel: 'CSV',
  isSynthetic: false,
  schemaVersion: 1,
  flowTypes: ['supplies'],
  entities: [
    { key: 'a', type: 'supplier', typeLabel: 'Supplier', name: 'A', attributes: {} },
    { key: 'b', type: 'factory', typeLabel: 'Factory', name: 'B', attributes: {} },
  ],
  relationships: [
    {
      key: 'r',
      type: 'supplies',
      typeLabel: 'supplies',
      source: 'a',
      destination: 'b',
      attributes: {},
    },
  ],
};
const sampleBase: NewWorld = {
  ...base,
  id: 'w2',
  name: 'Sample world',
  sourceLabel: SAMPLE_SOURCE_LABEL,
  isSynthetic: true,
  entities: base.entities.slice(0, 1),
  relationships: [],
};

const held: { bundle: ProtectedStores | null } = { bundle: null };
function Probe() {
  const stores = useProtectedStores();
  useEffect(() => {
    held.bundle = stores;
  }, [stores]);
  return null;
}

function current(): ProtectedStores {
  if (!held.bundle) throw new Error('no bundle');
  return held.bundle;
}

function Page({ view }: { view: 'explorer' | 'dashboard' }) {
  return view === 'explorer' ? <ExplorerView /> : <DashboardView />;
}

function setup(view: 'explorer' | 'dashboard' = 'explorer') {
  window.history.replaceState(null, '', '/app');
  render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>
          <Probe />
          <Header variant="app" />
          <Page view={view} />
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

async function add(input: NewWorld): Promise<World> {
  const result = await current().repositories.worlds.createWorld(input);
  if (!result.ok) throw new Error('create failed');
  act(() => {
    worldActions.addWorld(
      current().world,
      summarizeWorld(result.value),
      locationOfNewWorld(result.value),
    );
  });
  return result.value;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/app');
});
afterEach(cleanup);

describe('world switcher', () => {
  it('shows the empty state in header and views when no world exists', () => {
    setup('explorer');
    expect(screen.getByRole('button', { name: /World: none selected/ })).toBeTruthy();
    expect(screen.getByTestId('no-world').textContent).toContain('No world selected');
  });

  it('lists the sample and an imported world with accurate, non-persisted badges', async () => {
    const user = userEvent.setup();
    setup();
    await add(base);
    await add(sampleBase);
    await user.click(screen.getByRole('button', { name: /World: Sample world/ }));
    const list = screen.getByRole('list', { name: 'Worlds' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('Alpha world');
    expect(items[0]?.textContent).toContain(LOCATION_LABEL.session);
    expect(items[0]?.textContent).not.toContain('Synthetic');
    expect(items[1]?.textContent).toContain('Sample world');
    expect(items[1]?.textContent).toContain(LOCATION_LABEL.sample);
    expect(items[1]?.textContent).toContain('Synthetic data');
    for (const item of items) {
      expect(item.textContent).not.toMatch(/Cloud|synced|Local draft|saved to|on this device/i);
    }
    expect(LOCATION_LABEL.session).toContain('not saved');
  });

  it('classifies only the loaded sample as sample', () => {
    expect(locationOfNewWorld({ ...sampleBase, revision: 1, createdAt: 1 })).toBe('sample');
    expect(
      locationOfNewWorld({ ...sampleBase, sourceLabel: 'Other', revision: 1, createdAt: 1 }),
    ).toBe('session');
    expect(locationOfNewWorld({ ...base, isSynthetic: true, revision: 1, createdAt: 1 })).toBe(
      'session',
    );
  });

  it('switching updates the selection, Explorer and Dashboard without mutating the world', async () => {
    const user = userEvent.setup();
    setup('explorer');
    const first = await add(base);
    await add(sampleBase);
    const before = JSON.stringify(first);
    await waitFor(() => {
      expect(screen.getByTestId('selected-world').textContent).toContain('Sample world');
    });
    expect(screen.getByTestId('selected-world').textContent).toContain(
      '1 entities, 0 relationships',
    );
    await user.click(screen.getByRole('button', { name: /World: Sample world/ }));
    await user.click(screen.getByRole('button', { name: /Alpha world/ }));
    expect(current().world.getState().activeWorldId).toBe('w1');
    await waitFor(() => {
      expect(screen.getByTestId('selected-world').textContent).toContain('Alpha world');
    });
    expect(screen.getByTestId('selected-world').textContent).toContain(
      '2 entities, 1 relationships',
    );
    expect(screen.getByTestId('selected-world').textContent).toContain(LOCATION_LABEL.session);
    const stored = await current().repositories.worlds.getWorld('w1');
    expect(stored.ok && JSON.stringify(stored.value)).toBe(before);
    expect(current().world.getState().worlds).toHaveLength(2);
  });

  it('Dashboard reflects the selected world and its synthetic label', async () => {
    setup('dashboard');
    await add(sampleBase);
    await waitFor(() => {
      expect(screen.getByTestId('selected-world').textContent).toContain('1 entities');
    });
    const panel = screen.getByTestId('selected-world');
    expect(panel.textContent).toContain('Sample world');
    expect(panel.textContent).toContain('Synthetic data');
    expect(panel.textContent).toContain(LOCATION_LABEL.sample);
    act(() => {
      worldActions.selectWorld(current().world, 'nope');
    });
    expect(current().world.getState().activeWorldId).toBe('w2');
  });

  it('handles a selection whose world was removed from the repository', async () => {
    setup();
    await add(base);
    await add(sampleBase);
    await act(async () => {
      await current().repositories.worlds.deleteWorld('w2');
      // Re-select to trigger a reload against the repository.
      worldActions.addWorld(
        current().world,
        summarizeWorld({ ...sampleBase, revision: 2, createdAt: 1 }),
        'sample',
      );
    });
    await waitFor(() => {
      expect(
        current()
          .world.getState()
          .worlds.map((w) => w.summary.id),
      ).toEqual(['w1']);
    });
    expect(current().world.getState().activeWorldId).toBeNull();
    expect(screen.getByTestId('no-world')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /World: Alpha world|World: none selected/ }),
    ).toBeTruthy();
  });

  it('shows an error instead of loading forever when the repository fails', async () => {
    setup();
    await add(base);
    const spy = vi
      .spyOn(current().repositories.worlds, 'getWorld')
      .mockResolvedValue({ ok: false, error: { kind: 'unavailable', message: 'down' } } as never);
    await add({ ...base, id: 'w3', name: 'Gamma world' });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Could not load this world');
    });
    expect(screen.queryByText('Loading world')).toBeNull();
    expect(current().world.getState().worlds).toHaveLength(2);
    spy.mockRestore();
  });

  it('retries the read when the same world is selected again after a failed load', async () => {
    setup();
    await add(base);
    await screen.findByText(/entities,/);
    const real = current().repositories.worlds.getWorld.bind(current().repositories.worlds);
    const spy = vi.spyOn(current().repositories.worlds, 'getWorld').mockResolvedValueOnce({
      ok: false,
      error: { kind: 'unavailable', message: 'down' },
    } as never);
    await add({ ...base, id: 'w3', name: 'Gamma world' });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Could not load this world');
    });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockImplementation(real);
    // Selecting the same world again reads it again.
    act(() => {
      worldActions.selectWorld(current().world, 'w3');
    });
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    await screen.findByText(/entities,/);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('keeps showing the error when the retry fails too, and retries again on the next selection', async () => {
    setup();
    await add(base);
    const down = { ok: false, error: { kind: 'unavailable', message: 'down' } } as never;
    const spy = vi.spyOn(current().repositories.worlds, 'getWorld').mockResolvedValue(down);
    await add({ ...base, id: 'w3', name: 'Gamma world' });
    await screen.findByRole('alert');
    act(() => {
      worldActions.selectWorld(current().world, 'w3');
    });
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(2);
    });
    await screen.findByRole('alert');
    act(() => {
      worldActions.selectWorld(current().world, 'w3');
    });
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(3);
    });
    spy.mockRestore();
  });

  it('does not read a loaded world again when it is selected again', async () => {
    setup();
    await add(base);
    await screen.findByText(/entities,/);
    const spy = vi.spyOn(current().repositories.worlds, 'getWorld');
    act(() => {
      worldActions.selectWorld(current().world, 'w1');
    });
    await screen.findByText(/entities,/);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('clears an active id that has no list entry', async () => {
    setup();
    act(() => {
      worldActions.setActiveWorld(current().world, 'ghost');
    });
    await waitFor(() => {
      expect(current().world.getState().activeWorldId).toBeNull();
    });
    expect(screen.getByTestId('no-world')).toBeTruthy();
  });

  it('closes on Escape and has no axe violations while open', async () => {
    const user = userEvent.setup();
    setup();
    await add(base);
    const trigger = screen.getByRole('button', { name: /World: Alpha world/ });
    await user.click(trigger);
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('list', { name: 'Worlds' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('worldActions', () => {
  it('upserts by id, selects, ignores unknown ids and clears a removed selection', () => {
    const store = createWorldStore();
    const w = (id: string, name: string) =>
      summarizeWorld({ ...base, id, name, revision: 1, createdAt: 1 });
    worldActions.addWorld(store, w('x', 'X'), 'session');
    worldActions.addWorld(store, w('y', 'Y'), 'sample');
    worldActions.addWorld(store, w('x', 'X2'), 'session');
    expect(store.getState().worlds.map((i) => i.summary.name)).toEqual(['X2', 'Y']);
    expect(store.getState().activeWorldId).toBe('x');
    worldActions.selectWorld(store, 'y');
    worldActions.selectWorld(store, 'zzz');
    expect(store.getState().activeWorldId).toBe('y');
    worldActions.removeWorld(store, 'x');
    expect(store.getState().activeWorldId).toBe('y');
    worldActions.removeWorld(store, 'y');
    expect(store.getState().activeWorldId).toBeNull();
    expect(store.getState().worlds).toEqual([]);
  });
});
