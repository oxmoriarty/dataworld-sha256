// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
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

describe('Explorer compare view', () => {
  async function shown() {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(small);
    await screen.findByTestId('explorer-canvas');
    expect(screen.queryByTestId('compare-toggle')).toBeNull();
    expect(screen.queryByTestId('diff-table')).toBeNull();
    act(() => {
      scenarioActions.setActiveRun(current().scenario, runFor(world));
    });
    await screen.findByTestId('compare-toggle');
    return world;
  }
  const canvas = () => screen.getByTestId('explorer-canvas');
  const original = () => screen.getByRole('radio', { name: 'Original' });
  const simulated = () => screen.getByRole('radio', { name: 'Simulated' });

  it('defaults to Simulated; Original removes every disruption styling, Simulated restores it', async () => {
    const user = userEvent.setup();
    await shown();
    expect((simulated() as HTMLInputElement).checked).toBe(true);
    expect(canvas().getAttribute('data-compare-view')).toBe('simulated');
    expect(canvas().getAttribute('data-scenario-active')).toBe('true');
    expect(canvas().getAttribute('data-disrupted-keys')).toBe('a');
    expect(screen.getByTestId('legend-scenario')).toBeTruthy();

    await user.click(original());
    expect(canvas().getAttribute('data-compare-view')).toBe('original');
    expect(canvas().getAttribute('data-scenario-active')).toBe('false');
    for (const attr of ['data-disrupted-keys', 'data-affected-keys', 'data-retains-keys']) {
      expect(canvas().getAttribute(attr)).toBe('');
    }
    expect(canvas().getAttribute('data-affected-edges')).toBe('');
    expect(canvas().querySelector('[data-scenario-state]')).toBeNull();
    expect(canvas().querySelector('.dw-disrupted, .dw-affected, .dw-affected-edge')).toBeNull();
    expect(screen.queryByTestId('legend-scenario')).toBeNull();
    // The diff table and limitations stay while a run exists.
    expect(screen.getByTestId('diff-table')).toBeTruthy();
    expect(screen.getByTestId('limitations')).toBeTruthy();

    await user.click(simulated());
    expect(canvas().getAttribute('data-scenario-active')).toBe('true');
    expect(canvas().getAttribute('data-disrupted-keys')).toBe('a');
  });

  it('shows no inspector scenario section in Original and shows it in Simulated', async () => {
    await shown();
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Fab' } });
    fireEvent.click(await screen.findByRole('button', { name: /Fab/ }));
    expect(screen.getByTestId('inspector-role').textContent).toBe('Affected');
    fireEvent.click(original());
    expect(screen.queryByTestId('inspector-scenario')).toBeNull();
    expect(screen.queryByTestId('inspector-role')).toBeNull();
    fireEvent.click(simulated());
    expect(screen.getByTestId('inspector-role').textContent).toBe('Affected');
  });

  it('is operable by keyboard with arrow keys', async () => {
    const user = userEvent.setup();
    await shown();
    simulated().focus();
    await user.keyboard('{ArrowUp}');
    expect((original() as HTMLInputElement).checked).toBe(true);
    expect(canvas().getAttribute('data-scenario-active')).toBe('false');
    await user.keyboard('{ArrowDown}');
    expect((simulated() as HTMLInputElement).checked).toBe(true);
    expect(canvas().getAttribute('data-scenario-active')).toBe('true');
  });

  it('shows the diff values of the run in a labelled table', async () => {
    const world = await shown();
    const built = buildGraph(world);
    if (!built.ok) throw new Error('graph');
    const { diff } = computeScenarioResult(built.value.index, ['a'], ['supplies']);
    const text = (id: string) => screen.getByTestId(id).textContent;
    expect(text('diff-changed-after')).toBe(String(diff.entitiesChangedState.length));
    expect(text('diff-rels-after')).toBe(String(diff.affectedRelationshipCount));
    expect(text('diff-reach-before')).toBe(String(diff.sourceReachable.before));
    expect(text('diff-reach-after')).toBe(String(diff.sourceReachable.after));
    const groups = screen.getByTestId('connected-groups-label');
    expect(groups.textContent).toBe('Connected groups');
    expect(groups.getAttribute('aria-describedby')).toBe(
      screen.getByTestId('connected-groups-tooltip').id,
    );
    expect(screen.getByTestId('connected-groups-tooltip').textContent).toContain(
      'weakly connected components',
    );
    expect(text('diff-groups-before')).toBe(String(diff.weakComponents.before));
    expect(text('diff-groups-after')).toBe(String(diff.weakComponents.after));
    // Hand-computed for the small world: a disrupted, f affected, r1 affected.
    expect(diff.entitiesChangedState.map((c) => `${c.key}:${c.to}`)).toEqual([
      'a:offline',
      'f:affected',
    ]);
    expect(diff.affectedRelationships).toEqual(['r1']);
    expect(diff.weakComponents).toEqual({ before: 2, after: 2 });
    // Sources are entities with no inbound flow relationship: before a and z (a reaches f), so
    // a, f, z = 3; with a offline f has an inbound flow edge again, so only z remains = 1.
    expect(diff.sourceReachable).toEqual({ before: 3, after: 1 });
    const table = within(screen.getByTestId('diff-changed'));
    expect(table.getByText('Alpha (a)')).toBeTruthy();
    expect(table.getByText('disrupted (offline)')).toBeTruthy();
    expect(table.getByText('affected')).toBeTruthy();
  });

  it('has no axe violations in either view', async () => {
    const user = userEvent.setup();
    const world = await shown();
    expect(world.id).toBe('small');
    const container = document.body;
    expect((await axe.run(container)).violations).toEqual([]);
    await user.click(original());
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
