// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGraph } from '../../core/graph';
import type { NewWorld, World } from '../../core/model/types';
import {
  LIMITATION_AFFECTED_MEANING,
  LIMITATION_CONNECTIVITY_ONLY,
  LIMITATION_NO_OPERATIONAL_DATA,
  LIMITATION_OFFLINE_OUTGOING,
  LIMITATION_SYNTHETIC,
  computeScenarioResult,
} from '../../core/simulation';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  scenarioActions,
  sessionActions,
  summarizeWorld,
  useProtectedStores,
  worldActions,
  type ProtectedStores,
} from '../../state';
import { locationOfNewWorld } from '../worlds/worldLocation';
import ExplorerView from './Explorer';

const held: { bundle: ProtectedStores | null } = { bundle: null };
function Probe() {
  const stores = useProtectedStores();
  useEffect(() => {
    held.bundle = stores;
  }, [stores]);
  return null;
}
const current = (): ProtectedStores => {
  if (!held.bundle) throw new Error('no bundle');
  return held.bundle;
};

beforeAll(() => {
  class RO {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  class DM {
    m22 = 1;
  }
  vi.stubGlobal('ResizeObserver', RO);
  vi.stubGlobal('DOMMatrix', DM);
});
afterAll(() => {
  vi.unstubAllGlobals();
});
beforeEach(() => {
  window.history.replaceState(null, '', '/app/explorer');
});
afterEach(cleanup);

function setup() {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <ExplorerView />
          </main>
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

const small: NewWorld = {
  id: 'small',
  name: 'Small',
  sourceLabel: 'test',
  isSynthetic: true,
  schemaVersion: 1,
  flowTypes: ['supplies'],
  entities: [
    { key: 'a', type: 'sup', typeLabel: 'Supplier', name: 'Alpha', attributes: {} },
    { key: 'f', type: 'fac', typeLabel: 'Factory', name: 'Fab', attributes: {} },
    { key: 'z', type: 'aud', typeLabel: 'Auditor', name: 'Zed', attributes: {} },
  ],
  relationships: [
    {
      key: 'r1',
      type: 'supplies',
      typeLabel: 'supplies',
      source: 'a',
      destination: 'f',
      attributes: {},
    },
    {
      key: 'r3',
      type: 'audits',
      typeLabel: 'audits',
      source: 'z',
      destination: 'f',
      attributes: {},
    },
  ],
};

function runFor(world: World, patch: { worldId?: string; worldRevision?: number } = {}) {
  const built = buildGraph(world);
  if (!built.ok) throw new Error('graph');
  const result = computeScenarioResult(built.value.index, ['a'], ['supplies']);
  return {
    worldId: world.id,
    worldRevision: world.revision,
    disrupted: ['a'],
    flowTypes: ['supplies'],
    result,
    ...patch,
  };
}

describe('Explorer scenario display', () => {
  it('shows all six limitation statements next to a shown scenario (R-6.7 AC1)', async () => {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(small);
    await screen.findByTestId('explorer-canvas');
    expect(screen.queryByTestId('limitations')).toBeNull();
    act(() => {
      scenarioActions.setActiveRun(current().scenario, runFor(world));
    });
    await screen.findByTestId('scenario-strip');
    const limits = screen.getByTestId('limitations').textContent;
    for (const s of [
      LIMITATION_CONNECTIVITY_ONLY,
      LIMITATION_NO_OPERATIONAL_DATA,
      LIMITATION_OFFLINE_OUTGOING,
      LIMITATION_AFFECTED_MEANING,
      'Relationship types excluded from propagation: audits.',
      LIMITATION_SYNTHETIC,
    ]) {
      expect(limits).toContain(s);
    }
  });

  it.each([
    ['worldId', { worldId: 'other' }],
    ['worldRevision', { worldRevision: 999 }],
  ])('ignores a run with a mismatched %s', async (_name, patch) => {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(small);
    await screen.findByTestId('explorer-canvas');
    act(() => {
      scenarioActions.setActiveRun(current().scenario, runFor(world, patch));
    });
    expect(screen.queryByTestId('scenario-strip')).toBeNull();
    expect(screen.queryByTestId('limitations')).toBeNull();
    expect(screen.getByTestId('explorer-canvas').getAttribute('data-scenario-active')).toBe(
      'false',
    );
  });
});
