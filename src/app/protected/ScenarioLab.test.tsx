// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCsvText } from '../../adapters/csv/parseCsv';
import type { NewWorld, World } from '../../core/model/types';
import {
  ALTERNATIVES_STRUCTURAL_STATEMENT,
  LIMITATION_AFFECTED_MEANING,
  LIMITATION_CONNECTIVITY_ONLY,
  LIMITATION_NO_OPERATIONAL_DATA,
  LIMITATION_OFFLINE_OUTGOING,
  LIMITATION_SYNTHETIC,
} from '../../core/simulation';
import { loadSample, type SampleFetch, type SampleParse } from '../../services/importer/loadSample';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  summarizeWorld,
  useProtectedStores,
  worldActions,
  type ProtectedStores,
} from '../../state';
import { locationOfNewWorld } from '../worlds/worldLocation';
import ScenarioLabView from './ScenarioLab';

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

function setup(url = '/app/scenarios') {
  window.history.replaceState(null, '', url);
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <ScenarioLabView />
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

const read = (name: string): string =>
  readFileSync(path.resolve(process.cwd(), 'src/data/sample', `${name}.csv`), 'utf8');
const fetchFile: SampleFetch = (url) =>
  Promise.resolve({
    ok: true,
    status: 200,
    text: () => Promise.resolve(read(url.endsWith('entities.csv') ? 'entities' : 'relationships')),
  });
const parseFile: SampleParse = async (file, options) =>
  parseCsvText(await file.text(), { ...options });

async function sampleInput(): Promise<NewWorld> {
  const r = await loadSample({
    repository: {
      createWorld: (w: NewWorld) => Promise.resolve({ ok: true, value: w as World }),
    } as never,
    parseFile,
    fetchFile,
    newId: () => 'sample-1',
  });
  if (!r.ok) throw new Error('sample failed');
  return r.value;
}

/** Two suppliers feed one factory over `supplies`; an `audits` link is not a flow by default. */
const small: NewWorld = {
  id: 'small',
  name: 'Small',
  sourceLabel: 'test',
  isSynthetic: false,
  schemaVersion: 1,
  flowTypes: ['supplies'],
  entities: [
    { key: 'a', type: 'sup', typeLabel: 'Supplier', name: 'Alpha', attributes: {} },
    { key: 'b', type: 'sup', typeLabel: 'Supplier', name: 'Beta', attributes: {} },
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
      key: 'r2',
      type: 'supplies',
      typeLabel: 'supplies',
      source: 'b',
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

beforeEach(() => {
  window.history.replaceState(null, '', '/app/scenarios');
});
afterEach(cleanup);

const pick = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(await screen.findByRole('checkbox', { name }));
};

describe('Scenario Lab', () => {
  it('asks for a world when none is selected', async () => {
    setup();
    expect(await screen.findByTestId('no-world')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run scenario' })).toBeNull();
  });

  it('runs a scenario, shows the summary and limitations, and resets without touching the world', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const world = await add(small);
    const before = structuredClone(world);
    await screen.findByRole('button', { name: 'Run scenario' });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run scenario' }).disabled).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Reset scenario' })).toBeNull();

    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    const summary = await screen.findByTestId('result-summary');
    expect(summary.textContent).toBe('1 disrupted, 1 affected, 1 relationships affected.');
    expect(screen.getByTestId('scenario-result').textContent).toContain('Fab (f): 1');
    expect(current().scenario.getState().activeRun?.disrupted).toEqual(['a']);

    // Alternatives: Beta also supplies the factory, so the factory keeps a path.
    const alt = screen.getByTestId('scenario-alternatives');
    expect(alt.textContent).toContain(ALTERNATIVES_STRUCTURAL_STATEMENT);
    expect(alt.textContent).toContain('Alpha (a) to Fab (f): Beta (b)');
    expect(alt.textContent).toContain(
      'Every affected entity still has a path from a source entity.',
    );

    const compare = screen.getByTestId('scenario-compare');
    expect(compare.textContent).toContain('Entities reachable from a source: ');
    expect(compare.textContent).toContain('2 before, 2 after');
    expect(compare.textContent).not.toContain('weak components');
    const groups = within(compare).getByTestId('connected-groups-label');
    const tip = within(compare).getByTestId('connected-groups-tooltip');
    expect(groups.getAttribute('aria-describedby')).toBe(tip.id);
    expect(tip.textContent).toContain('weakly connected components');
    expect(tip.textContent).toContain('relationship direction is ignored');

    const limits = screen.getByTestId('limitations').textContent;
    for (const s of [
      LIMITATION_CONNECTIVITY_ONLY,
      LIMITATION_NO_OPERATIONAL_DATA,
      LIMITATION_OFFLINE_OUTGOING,
      LIMITATION_AFFECTED_MEANING,
      'Relationship types excluded from propagation: audits.',
    ]) {
      expect(limits).toContain(s);
    }
    expect(limits).not.toContain(LIMITATION_SYNTHETIC);

    await user.click(screen.getByRole('button', { name: 'Reset scenario' }));
    expect(screen.getByTestId('no-scenario')).toBeTruthy();
    expect(screen.queryByTestId('scenario-result')).toBeNull();
    expect(current().scenario.getState().activeRun).toBeNull();
    const after = await current().repositories.worlds.getWorld(world.id);
    expect(after.ok && after.value).toEqual(before);
  });

  it('resets with the keyboard shortcut only while a scenario exists', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    await user.keyboard('{Alt>}{Shift>}r{/Shift}{/Alt}');
    await waitFor(() => {
      expect(screen.queryByTestId('scenario-result')).toBeNull();
    });
    expect(current().scenario.getState().activeRun).toBeNull();
  });

  it('does not reset while typing in the entity search box', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    await user.click(screen.getByLabelText('Find entity'));
    await user.keyboard('{Alt>}{Shift>}r{/Shift}{/Alt}');
    expect(screen.getByTestId('scenario-result')).toBeTruthy();
    expect(current().scenario.getState().activeRun).not.toBeNull();
    // From a checkbox the shortcut still works.
    screen.getByRole('checkbox', { name: 'supplies' }).focus();
    await user.keyboard('{Alt>}{Shift>}r{/Shift}{/Alt}');
    await waitFor(() => {
      expect(current().scenario.getState().activeRun).toBeNull();
    });
  });

  it('recomputes when a flow type is toggled and lists the excluded types', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    await user.click(screen.getByRole('checkbox', { name: 'supplies' }));
    expect(screen.getByTestId('no-affected').textContent).toContain('No downstream entities');
    expect(screen.getByTestId('result-summary').textContent).toContain('0 affected');
    expect(screen.getByTestId('limitations').textContent).toContain(
      'Relationship types excluded from propagation: audits, supplies.',
    );
    expect(current().scenario.getState().activeRun?.flowTypes).toEqual([]);
  });

  it('states that a disrupted sink has no affected entities', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await pick(user, /Fab \(f\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    expect((await screen.findByTestId('no-affected')).textContent).toContain(
      'No downstream entities are affected',
    );
  });

  it('ignores duplicate selections and duplicate or unknown entity parameters', async () => {
    const user = userEvent.setup();
    setup('/app/scenarios?entity=a&entity=a&entity=nope&entity=%E0%A4');
    await screen.findByTestId('no-world');
    await add(small);
    const selected = await screen.findByTestId('selected-entities');
    expect(within(selected).getAllByRole('button')).toHaveLength(1);
    expect(within(selected).getByRole('button', { name: 'Remove Alpha (a)' })).toBeTruthy();
    // Nothing has run: a parameter only preselects.
    expect(screen.queryByTestId('scenario-result')).toBeNull();

    await pick(user, /Alpha \(a\)/);
    await pick(user, /Alpha \(a\)/);
    expect(screen.getByRole('heading', { name: 'Selected entities (1)' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    expect((await screen.findByTestId('result-summary')).textContent).toContain('1 disrupted');
  });

  it('ignores an entity parameter that is not in the world', async () => {
    setup('/app/scenarios?entity=missing');
    await screen.findByTestId('no-world');
    await add(small);
    await screen.findByRole('button', { name: 'Run scenario' });
    expect(screen.queryByTestId('selected-entities')).toBeNull();
    expect(screen.getByText('None selected.')).toBeTruthy();
  });

  it('does not list a substitute pair whose downstream entity is itself disrupted', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await pick(user, /Alpha \(a\)/);
    await pick(user, /Fab \(f\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    const alt = await screen.findByTestId('scenario-alternatives');
    expect(alt.textContent).toContain('No substitute entities to list.');
    expect(alt.textContent).toContain('not disrupted themselves');
  });

  it('on the sample: marks the dataset synthetic and runs with its six declared flow types', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(await sampleInput());
    await screen.findByRole('button', { name: 'Run scenario' });
    expect(screen.queryByTestId('flow-types-note')).toBeNull();
    for (const t of [
      'supplies',
      'manufactures',
      'assembles',
      'stores',
      'distributes',
      'delivers',
    ]) {
      expect(screen.getByRole<HTMLInputElement>('checkbox', { name: t }).checked).toBe(true);
    }
    await pick(user, /Lowden Cell Works \(bs-02\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    const summary = (await screen.findByTestId('result-summary')).textContent;
    expect(summary).toContain('1 disrupted, 15 affected, 22 relationships affected');
    expect(screen.getByTestId('limitations').textContent).toContain(LIMITATION_SYNTHETIC);
    expect(screen.getByTestId('limitations').textContent).not.toContain(
      'excluded from propagation',
    );
  });

  it('moves focus to a stable element after Reset and after removing a selection chip', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await pick(user, /Alpha \(a\)/);
    await pick(user, /Beta \(b\)/);
    await user.click(screen.getByRole('button', { name: 'Remove Alpha (a)' }));
    expect(screen.queryByRole('button', { name: 'Remove Alpha (a)' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Selected entities (1)' }),
    );

    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    await user.click(screen.getByRole('button', { name: 'Reset scenario' }));
    expect(screen.queryByRole('button', { name: 'Reset scenario' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('no-scenario'));
  });

  it('announces run, flow-type recompute and reset in a polite status region', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    const region = await screen.findByTestId('announcement');
    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('');
    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    expect(region.textContent).toBe(
      'Scenario updated: 1 disrupted, 1 affected, 1 relationships affected.',
    );
    await user.click(screen.getByRole('checkbox', { name: 'supplies' }));
    expect(region.textContent).toBe(
      'Scenario updated: 1 disrupted, 0 affected, 0 relationships affected.',
    );
    await user.click(screen.getByRole('button', { name: 'Reset scenario' }));
    expect(region.textContent).toBe('Scenario reset');
  });

  it('does not broaden when no declared flow type matches, and names both sides', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add({ ...small, flowTypes: ['goods'] });
    const note = await screen.findByTestId('flow-types-note');
    expect(note.textContent).toContain('no relationship uses: goods');
    expect(note.textContent).toContain(
      'not treated as flow unless you tick them: audits, supplies',
    );
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'supplies' }).checked).toBe(
      false,
    );
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'audits' }).checked).toBe(false);
    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    expect((await screen.findByTestId('result-summary')).textContent).toContain('0 affected');
    await user.click(screen.getByRole('checkbox', { name: 'supplies' }));
    expect((await screen.findByTestId('result-summary')).textContent).toContain('1 affected');
  });

  it('uses a separate note when the world declares no flow types', async () => {
    setup();
    await screen.findByTestId('no-world');
    await add({ ...small, id: 'no-flow', flowTypes: [] });
    const note = await screen.findByTestId('flow-types-note');
    expect(note.textContent).toContain('declares no flow types');
    expect(note.textContent).not.toContain('do not all match');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'supplies' }).checked).toBe(true);
  });

  it('shows no flow-types note when the declared types match', async () => {
    setup();
    await screen.findByTestId('no-world');
    await add({ ...small, flowTypes: ['supplies', 'audits'] });
    await screen.findByRole('button', { name: 'Run scenario' });
    expect(screen.queryByTestId('flow-types-note')).toBeNull();
  });

  it('preselects entities from a link that changes the query while the Lab is mounted', async () => {
    setup();
    await screen.findByTestId('no-world');
    await add(small);
    await screen.findByRole('button', { name: 'Run scenario' });
    expect(screen.queryByTestId('selected-entities')).toBeNull();
    act(() => {
      window.history.pushState(null, '', '/app/scenarios?entity=b');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const selected = await screen.findByTestId('selected-entities');
    expect(within(selected).getByRole('button', { name: 'Remove Beta (b)' })).toBeTruthy();
    expect(screen.queryByTestId('scenario-result')).toBeNull();
  });

  it('has no axe violations before and after a run', async () => {
    const user = userEvent.setup();
    const { container } = setup();
    await screen.findByTestId('no-world');
    await add(small);
    await screen.findByRole('button', { name: 'Run scenario' });
    expect((await axe.run(container)).violations).toEqual([]);
    await pick(user, /Alpha \(a\)/);
    await user.click(screen.getByRole('button', { name: 'Run scenario' }));
    await screen.findByTestId('scenario-result');
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
