// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { downloadTextFile } from '../worlds/downloadFile';

// Only the browser download is replaced, so the test can read what would be saved.
vi.mock('../worlds/downloadFile', () => ({ downloadTextFile: vi.fn() }));
const download = vi.mocked(downloadTextFile);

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
afterEach(() => {
  cleanup();
  download.mockClear();
});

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

  it('offers a provenance record for the shown report', async () => {
    await shown();
    const link = screen.getByRole('link', {
      name: 'Create provenance record from this report',
    });
    expect(link.getAttribute('href')).toBe('/app/provenance?new=scenario_report');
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

  it('downloads the JSON and Markdown report with stable text and file names', async () => {
    const user = userEvent.setup();
    const report = await shown();
    const json = screen.getByRole('button', { name: 'Download JSON' });
    const markdown = screen.getByRole('button', { name: 'Download Markdown' });
    expect(json.closest('[data-testid="report-downloads"]')?.className).toContain('print:hidden');
    expect(report.contains(json)).toBe(false);

    await user.click(json);
    await user.click(json);
    await user.click(markdown);
    await user.click(markdown);
    expect(download).toHaveBeenCalledTimes(4);
    const [j1, j2, m1, m2] = download.mock.calls;
    expect(j1?.[0]).toBe('impact-report-Small-unsaved.json');
    expect(j1?.[2]).toBe('application/json');
    expect(m1?.[0]).toBe('impact-report-Small-unsaved.md');
    expect(m1?.[2]).toBe('text/markdown');
    expect(j2?.[1]).toBe(j1?.[1]);
    expect(m2?.[1]).toBe(m1?.[1]);
    const parsed = JSON.parse(j1?.[1] ?? '') as { affectedByType: { entities: unknown[] }[] };
    expect(parsed.affectedByType[0]?.entities).toHaveLength(1);
    expect(m1?.[1]).toContain('## Limitations');
    const generated = within(report).getByTestId('report-generated').textContent;
    expect(m1?.[1]).toContain(`Generated: ${generated}`);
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

describe('Reports saving', () => {
  const HASH = `0x${'d'.repeat(64)}` as const;
  const hashed: NewWorld = { ...small, datasetHash: HASH };

  async function shownRun(save: boolean) {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(hashed);
    const r = run(world, ['a']);
    if (save) {
      const { saveScenario } = await import('../../services/scenarios/savedScenarios');
      const out = await saveScenario(
        current().repositories,
        { world, name: 'Alpha off', disrupted: ['a'], flowTypes: ['supplies'], result: r.result },
        { newId: () => crypto.randomUUID(), now: () => 1_700_000_000_000 },
      );
      if (!out.ok) throw new Error('save');
      act(() => {
        scenarioActions.setActiveRun(current().scenario, r);
        scenarioActions.setSaved(current().scenario, {
          run: r,
          scenarioId: out.value.scenario.id,
          resultId: out.value.result?.id ?? null,
        });
      });
    } else {
      act(() => {
        scenarioActions.setActiveRun(current().scenario, r);
      });
    }
    return world;
  }

  it('disables Save report with a reason until the scenario is saved', async () => {
    await shownRun(false);
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Save report' });
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/Save the scenario in Scenario Lab first/)).toBeTruthy();
  });

  it('saves the report against the stored result, lists it, and reopens it as stored', async () => {
    const user = userEvent.setup();
    const world = await shownRun(true);
    await user.click(await screen.findByRole('button', { name: 'Save report' }));
    expect((await screen.findByTestId('save-report-message')).textContent).toContain(
      'Saved for this session only',
    );
    const list = await screen.findByTestId('saved-reports');
    const open = await within(list).findByRole('button', { name: /^Open report saved/ });
    const stored = await current().repositories.reports.listReports(world.id);
    expect(stored.ok && stored.value.reports).toHaveLength(1);
    expect(stored.ok && stored.value.reports[0]?.report.format).toBe(1);
    await user.click(open);
    expect((await screen.findByTestId('saved-report-note')).textContent).toContain(
      'shown as stored',
    );
    expect(screen.getByTestId('report-scenario-id').textContent).not.toBe('');
    await user.click(screen.getByRole('button', { name: 'Close saved report' }));
    expect(await screen.findByTestId('report-downloads')).toBeTruthy();
  });

  it('warns with the count of saved reports that could not be read and never shows them', async () => {
    const user = userEvent.setup();
    await shownRun(true);
    const repo = current().repositories.reports;
    const real = repo.listReports.bind(repo);
    vi.spyOn(repo, 'listReports').mockImplementation(async (worldId) => {
      const r = await real(worldId);
      if (!r.ok) return r;
      const failed = [{ id: null, reason: 'invalid_record' as const }];
      return { ok: true, value: { reports: r.value.reports, failed } };
    });
    await user.click(await screen.findByRole('button', { name: 'Save report' }));
    const list = await screen.findByTestId('saved-reports');
    await within(list).findByRole('button', { name: /^Open report saved/ });
    expect((await within(list).findByTestId('unreadable-reports')).textContent).toBe(
      '1 saved report could not be read.',
    );
  });

  it('lists saved reports even when no scenario is active', async () => {
    const user = userEvent.setup();
    const world = await shownRun(true);
    await user.click(await screen.findByRole('button', { name: 'Save report' }));
    await screen.findByTestId('save-report-message');
    act(() => {
      scenarioActions.resetRun(current().scenario);
    });
    await screen.findByTestId('no-scenario');
    expect(
      await within(screen.getByTestId('saved-reports')).findAllByRole('listitem'),
    ).toHaveLength(1);
    expect(world.id).toBe('small');
  });

  it('says a report could not be read when its stored data fails the integrity check', async () => {
    const user = userEvent.setup();
    const world = await shownRun(true);
    const saved = current().scenario.getState().saved;
    await current().repositories.reports.saveReport({
      id: 'bad-report',
      worldId: world.id,
      scenarioResultId: saved?.resultId ?? '',
      createdAt: 1_700_000_000_000,
      report: { format: 1, nonsense: true },
    });
    // Saving a good report reloads the list, which now holds both. The older one is the bad one.
    await user.click(await screen.findByRole('button', { name: 'Save report' }));
    const list = await screen.findByTestId('saved-reports');
    await waitFor(() => {
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    });
    const [oldest] = within(list).getAllByRole('button', { name: /^Open report saved/ });
    if (!oldest) throw new Error('no saved report');
    await user.click(oldest);
    expect((await screen.findByRole('alert')).textContent).toContain('integrity check');
  });
});
