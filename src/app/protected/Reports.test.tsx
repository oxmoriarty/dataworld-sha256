// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildGraph } from '../../core/graph';
import type { NewWorld, World } from '../../core/model/types';
import { GLOSSARY } from '../../core/report';
import { computeScenarioResult } from '../../core/simulation';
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
import ReportsView from './Reports';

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

function setup() {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <ReportsView />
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
    { key: 'f/1', type: 'fac', typeLabel: 'Factory', name: 'Fab', attributes: {} },
    { key: 'z', type: 'aud', typeLabel: 'Auditor', name: 'Zed', attributes: {} },
  ],
  relationships: [
    {
      key: 'r1',
      type: 'supplies',
      typeLabel: 'supplies',
      source: 'a',
      destination: 'f/1',
      attributes: {},
    },
    {
      key: 'r3',
      type: 'audits',
      typeLabel: 'audits',
      source: 'z',
      destination: 'f/1',
      attributes: {},
    },
  ],
};

function run(world: World, disrupted: string[]) {
  const built = buildGraph(world);
  if (!built.ok) throw new Error('graph');
  const result = computeScenarioResult(built.value.index, disrupted, ['supplies']);
  return {
    worldId: world.id,
    worldRevision: world.revision,
    disrupted,
    flowTypes: ['supplies'],
    result,
  };
}

beforeEach(() => {
  window.history.replaceState(null, '', '/app/reports');
});
afterEach(cleanup);

describe('Reports view', () => {
  it('asks for a world when none is selected', async () => {
    setup();
    expect(await screen.findByTestId('no-world')).toBeTruthy();
    expect(screen.queryByTestId('report')).toBeNull();
  });

  it('says there is no report without an active run, and links to the Scenario Lab', async () => {
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    const empty = await screen.findByTestId('no-scenario');
    expect(
      within(empty).getByRole('link', { name: 'Go to Scenario Lab' }).getAttribute('href'),
    ).toBe('/app/scenarios');
    expect(screen.queryByTestId('report')).toBeNull();
  });

  it('ignores a run for another world revision', async () => {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(small);
    await screen.findByTestId('no-scenario');
    act(() => {
      scenarioActions.setActiveRun(current().scenario, {
        ...run(world, ['a']),
        worldRevision: world.revision + 1,
      });
    });
    expect(screen.queryByTestId('report')).toBeNull();
  });

  async function shown(disrupted = ['a']) {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(small);
    await screen.findByTestId('no-scenario');
    act(() => {
      scenarioActions.setActiveRun(current().scenario, run(world, disrupted));
    });
    return screen.findByTestId('report');
  }

  it('shows the report content, summary first', async () => {
    const report = await shown();
    const headings = within(report)
      .getAllByRole('heading')
      .map((h) => h.textContent);
    expect(headings[0]).toBe('Impact report');
    expect(headings[1]).toBe('Summary');
    expect(within(report).getByTestId('report-scenario-id').textContent).toBe(
      'Unsaved session scenario',
    );
    expect(within(report).getByTestId('report-generated').textContent).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z UTC$/,
    );
    expect(within(report).getByTestId('report-dataset-hash').textContent).toBe('not available');
    expect(within(report).getByText('Small (synthetic data)')).toBeTruthy();
    expect(within(report).getByTestId('report-disrupted').textContent).toContain(
      'Alpha (a), Supplier, set_state offline',
    );
    const groups = within(report).getAllByTestId('report-affected-group');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.textContent).toContain('Factory (1)');
    expect(groups[0]?.textContent).toContain('Fab (f/1): 1 hop');
    expect(within(report).getByTestId('limitations').textContent).toContain('connectivity');
    expect(within(report).getByTestId('report-glossary').querySelectorAll('dt')).toHaveLength(
      GLOSSARY.length,
    );
    // Level-one heading is the view's; sections are never skipped below it.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('keeps the generation time stable across re-renders of the same run', async () => {
    const report = await shown();
    const first = within(report).getByTestId('report-generated').textContent;
    act(() => {
      scenarioActions.setActiveScenario(current().scenario, 'sc-1');
    });
    expect(screen.getByTestId('report-scenario-id').textContent).toBe('sc-1');
    expect(screen.getByTestId('report-generated').textContent).toBe(first);
  });

  it('links every entity to the Explorer with an encoded entity query', async () => {
    const report = await shown();
    const links = within(report)
      .getAllByRole('link')
      .map((l) => l.getAttribute('href'));
    expect(links).toContain('/app/explorer?entity=a');
    expect(links).toContain('/app/explorer?entity=f%2F1');
    for (const href of links) expect(href).toMatch(/^\/app\/explorer\?entity=/);
    const fab = within(report).getAllByRole('link', { name: 'Fab (f/1)' });
    expect(fab.length).toBeGreaterThan(0);
    for (const l of fab) expect(l.getAttribute('href')).toBe('/app/explorer?entity=f%2F1');
  });

  it('says so when nothing is affected', async () => {
    const report = await shown(['f/1']);
    expect(within(report).getByTestId('report-no-affected')).toBeTruthy();
    expect(within(report).queryAllByTestId('report-affected-group')).toHaveLength(0);
  });

  it('explains a glossary term on focus and dismisses it with Escape', async () => {
    const user = userEvent.setup();
    const report = await shown();
    const term = within(report).getByText('hops');
    const tip = document.getElementById(term.getAttribute('aria-describedby') ?? '');
    expect(tip?.getAttribute('role')).toBe('tooltip');
    expect(tip?.textContent).toBe('One relationship followed from one entity to the next.');
    expect(tip?.getAttribute('data-dismissed')).toBe('false');
    await user.tab();
    while (document.activeElement !== term) await user.tab();
    expect(document.activeElement).toBe(term);
    await user.keyboard('{Escape}');
    expect(tip?.getAttribute('data-dismissed')).toBe('true');
    expect(document.activeElement).toBe(term);
  });

  it('has no axe violations', async () => {
    const report = await shown();
    const results = await axe.run(report.closest('main') ?? report, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
