// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProvenanceEvent, World } from '../../../core/model/types';
import { createInMemoryRepositories } from '../../../adapters/memory/memoryRepositories';
import * as flow from '../../../adapters/flow';
import { buildGraph } from '../../../core/graph';
import { computeScenarioResult } from '../../../core/simulation';
import { ExplorerCanvas, MINIMAP_MAX_NODES, RENDER_THRESHOLD } from './ExplorerCanvas';
import { Legend } from './Legend';
import { buildTypeStyles } from './palette';
import { LABEL_ZOOM_THRESHOLD, labelsVisibleAt } from './RelationshipEdge';

vi.mock('../../../adapters/flow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../adapters/flow')>();
  return { ...actual, layoutWorld: vi.fn(actual.layoutWorld) };
});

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
afterEach(cleanup);

const world = {
  id: 'w',
  name: 'W',
  entities: [
    { key: 'a', id: 'a', type: 'supplier', typeLabel: 'Supplier', name: 'Alpha', attributes: {} },
    { key: 'b', id: 'b', type: 'factory', typeLabel: 'Factory', name: 'Beta', attributes: {} },
  ],
  relationships: [
    {
      key: 'r1',
      id: 'r1',
      source: 'a',
      destination: 'b',
      type: 'supplies',
      typeLabel: 'supplies',
    },
  ],
} as unknown as World;

describe('ExplorerCanvas', () => {
  it('shows counts, controls, minimap and a legend of the types present', () => {
    render(<ExplorerCanvas world={world} />);
    expect(screen.getByTestId('canvas-counts').textContent).toContain(
      '2 entities and 1 relationships',
    );
    expect(screen.getByRole('region', { name: 'Legend' }).textContent).toContain('Supplier');
    expect(screen.getByRole('region', { name: 'Legend' }).textContent).toContain('Factory');
    expect(screen.getByLabelText('Minimap')).toBeTruthy();
    expect(screen.getByRole('button', { name: /fit view/i })).toBeTruthy();
  });
});

function worldOf(count: number): World {
  return {
    id: 'big',
    name: 'Big',
    entities: Array.from({ length: count }, (_, i) => ({
      key: `e${String(i)}`,
      id: `e${String(i)}`,
      type: 'thing',
      typeLabel: 'Thing',
      name: `Thing ${String(i)}`,
      attributes: {},
    })),
    relationships: [],
  } as unknown as World;
}

describe('scenario styling', () => {
  const result = computeScenarioResult(
    (() => {
      const built = buildGraph(world);
      if (!built.ok) throw new Error('bad graph');
      return built.value.index;
    })(),
    ['a'],
    ['supplies'],
  );
  const attr = (name: string) => screen.getByTestId('explorer-canvas').getAttribute(name);

  it('sets the scenario data attributes from the result, and baseline has none', () => {
    const view = render(<ExplorerCanvas world={world} scenario={result} />);
    expect(attr('data-scenario-active')).toBe('true');
    expect(attr('data-disrupted-keys')).toBe('a');
    expect(attr('data-affected-keys')).toBe('b');
    expect(attr('data-retains-keys')).toBe('');
    expect(attr('data-affected-edges')).toBe('r1');
    expect(screen.getByTestId('legend-scenario').textContent).toContain('Source path retained');
    view.rerender(<ExplorerCanvas world={world} scenario={null} />);
    expect(attr('data-scenario-active')).toBe('false');
    expect(attr('data-disrupted-keys')).toBe('');
    expect(attr('data-affected-keys')).toBe('');
    expect(attr('data-affected-edges')).toBe('');
    expect(screen.queryByTestId('legend-scenario')).toBeNull();
  });

  it('does not lay the world out again when the scenario changes', () => {
    const layoutWorld = vi.mocked(flow.layoutWorld);
    const view = render(<ExplorerCanvas world={world} />);
    const calls = layoutWorld.mock.calls.length;
    view.rerender(<ExplorerCanvas world={world} scenario={result} />);
    view.rerender(<ExplorerCanvas world={world} scenario={null} />);
    expect(layoutWorld.mock.calls.length).toBe(calls);
  });

  it('shows the scenario section in the inspector, with an empty state at baseline', async () => {
    const view = render(<ExplorerCanvas world={world} scenario={result} />);
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Beta' } });
    fireEvent.click(await screen.findByRole('button', { name: /Beta/ }));
    expect(screen.getByTestId('inspector-role').textContent).toBe('Affected');
    expect(screen.getByTestId('inspector-path').getAttribute('data-path-keys')).toBe('a,b');
    expect(screen.getByTestId('inspector-disrupting').textContent).toBe('Alpha');
    view.rerender(<ExplorerCanvas world={world} scenario={null} />);
    expect(screen.queryByTestId('inspector-scenario')).toBeNull();
    expect(screen.getByTestId('inspector').textContent).toContain('No scenario is active');
  });

  it('has no axe violations with a scenario shown', async () => {
    const { container } = render(<ExplorerCanvas world={world} scenario={result} />);
    const r = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(r.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe('canvas thresholds', () => {
  it('draws the minimap at the cap and omits it one node above', () => {
    const at = render(<ExplorerCanvas world={worldOf(MINIMAP_MAX_NODES)} />);
    expect(screen.queryByLabelText('Minimap')).not.toBeNull();
    at.unmount();
    render(<ExplorerCanvas world={worldOf(MINIMAP_MAX_NODES + 1)} />);
    expect(screen.queryByLabelText('Minimap')).toBeNull();
  });

  it('shows edge labels from the 0.6 zoom threshold upward', () => {
    expect(LABEL_ZOOM_THRESHOLD).toBe(0.6);
    expect(labelsVisibleAt(0.59)).toBe(false);
    expect(labelsVisibleAt(0.6)).toBe(true);
    expect(labelsVisibleAt(1)).toBe(true);
  });
});

describe('inspector', () => {
  it('opens on selection from search and follows a relationship row', async () => {
    render(<ExplorerCanvas world={world} />);
    expect(screen.getByTestId('inspector').textContent).toContain('Select an entity');
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Alpha' } });
    fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }));
    const panel = screen.getByTestId('inspector');
    expect(panel.getAttribute('data-entity-key')).toBe('a');
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Outgoing relationships' })).getByRole('button'),
    );
    expect(screen.getByTestId('inspector').getAttribute('data-entity-key')).toBe('b');
    expect(screen.getByTestId('explorer-canvas').getAttribute('data-selected-key')).toBe('b');
  });

  it('lists the records of the selected entity with their derived status, from the repository', async () => {
    const stored = (id: string, entityKey: string, receipt?: 'success'): ProvenanceEvent => ({
      id,
      type: 'entity_state_change',
      worldId: 'big',
      entityKey,
      schemaVersion: 1,
      canonicalJson: '{}',
      salt: `0x${'11'.repeat(32)}`,
      eventHash: `0x${id.repeat(64).slice(0, 64)}`,
      createdAt: 1_700_000_000,
      transactions:
        receipt === undefined
          ? []
          : [
              {
                id: `t${id}`,
                txHash: `0x${'22'.repeat(32)}`,
                chainId: 84532,
                contract: `0x${'33'.repeat(20)}`,
                submitter: `0x${'44'.repeat(20)}`,
                submittedAt: 1_700_000_100,
                receipt,
                blockNumber: '5',
              },
            ],
      verifications: [],
    });
    const provenance = {
      listEvents: () =>
        Promise.resolve({
          ok: true as const,
          value: {
            events: [stored('1', 'e7'), stored('2', 'e7', 'success'), stored('3', 'e8')],
            failed: [],
          },
        }),
    };
    // Above the render threshold nothing is drawn, so the inspector is the only panel updating.
    render(<ExplorerCanvas world={worldOf(RENDER_THRESHOLD + 1)} provenance={provenance} />);
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Thing 7' } });
    const [first] = await screen.findAllByRole('button', { name: /Thing 7/ });
    fireEvent.click(first ?? document.body);
    const records = await screen.findAllByTestId('inspector-record');
    expect(records.map((r) => within(r).getByTestId('status-chip').textContent)).toEqual([
      'Local only',
      'Confirmed',
    ]);
    // Another entity's record is not listed here: three records exist, two belong to this entity.
    expect(records).toHaveLength(2);
  });

  it('works above the render threshold, where nothing is drawn', async () => {
    render(<ExplorerCanvas world={worldOf(RENDER_THRESHOLD + 1)} />);
    expect(screen.queryByTestId('explorer-canvas')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Thing 7' } });
    const [first] = await screen.findAllByRole('button', { name: /Thing 7/ });
    fireEvent.click(first ?? document.body);
    expect(screen.getByTestId('inspector').getAttribute('data-entity-key')).toBe('e7');
  });

  it('selects the entity named by the query above the render threshold', () => {
    window.history.replaceState(null, '', '/app/explorer?entity=e42');
    try {
      render(<ExplorerCanvas world={worldOf(RENDER_THRESHOLD + 1)} />);
      expect(screen.queryByTestId('explorer-canvas')).toBeNull();
      expect(screen.getByTestId('inspector').getAttribute('data-entity-key')).toBe('e42');
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});

describe('render threshold', () => {
  it('draws at the threshold and shows the safeguard panel one entity above', () => {
    expect(RENDER_THRESHOLD).toBe(2000);
    const at = render(<ExplorerCanvas world={worldOf(RENDER_THRESHOLD)} />);
    expect(screen.queryByTestId('explorer-too-large')).toBeNull();
    expect(screen.getByTestId('explorer-canvas')).toBeTruthy();
    at.unmount();
    render(<ExplorerCanvas world={worldOf(RENDER_THRESHOLD + 1)} />);
    const panel = screen.getByTestId('explorer-too-large');
    expect(panel.textContent).toContain('Too large to draw, apply a filter');
    expect(panel.textContent).toContain('rendering safeguard');
    expect(panel.textContent).toContain('same for everyone');
    expect(screen.queryByTestId('explorer-canvas')).toBeNull();
    // Filters and Reset layout stay on the page.
    expect(screen.getByRole('button', { name: 'Reset layout' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Entity types' })).toBeTruthy();
  });

  it('draws again once filters bring the count to the threshold', () => {
    const w = worldOf(RENDER_THRESHOLD + 1);
    const mixed = {
      ...w,
      entities: w.entities.map((e, i) =>
        i < 10 ? { ...e, type: 'extra', typeLabel: 'Extra' } : e,
      ),
    } as World;
    render(<ExplorerCanvas world={mixed} />);
    expect(screen.getByTestId('explorer-too-large')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Extra/ }));
    expect(screen.queryByTestId('explorer-too-large')).toBeNull();
    expect(screen.getByTestId('explorer-canvas')).toBeTruthy();
  });

  it('lays out the whole world at or under the threshold and only shown entities above it', () => {
    const layoutSpy = vi.mocked(flow.layoutWorld);
    layoutSpy.mockClear();
    render(<ExplorerCanvas world={worldOf(RENDER_THRESHOLD)} />);
    expect(layoutSpy).toHaveBeenCalledTimes(1);
    expect(layoutSpy.mock.calls[0]?.[0].entities).toHaveLength(RENDER_THRESHOLD);
    cleanup();

    const w = worldOf(RENDER_THRESHOLD + 11);
    const mixed = {
      ...w,
      entities: w.entities.map((e, i) =>
        i < 10 ? { ...e, type: 'extra', typeLabel: 'Extra' } : e,
      ),
      relationships: [
        { key: 'r0', id: 'r0', source: 'e0', destination: 'e20', type: 'x', typeLabel: 'x' },
        { key: 'r1', id: 'r1', source: 'e20', destination: 'e21', type: 'x', typeLabel: 'x' },
      ],
    } as unknown as World;
    layoutSpy.mockClear();
    render(<ExplorerCanvas world={mixed} />);
    // Too large: nothing is laid out.
    expect(layoutSpy).not.toHaveBeenCalled();
    // Hiding 'thing' leaves 10 entities; layout covers only those, and no relationship survives.
    fireEvent.click(screen.getByRole('checkbox', { name: /Thing/ }));
    expect(layoutSpy).toHaveBeenCalledTimes(1);
    const input = layoutSpy.mock.calls[0]?.[0];
    expect(input?.entities).toHaveLength(10);
    expect(input?.entities.every((e) => e.type === 'extra')).toBe(true);
    expect(input?.relationships).toHaveLength(0);
    layoutSpy.mockClear();
    // Showing all again goes back over the threshold: no layout.
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(layoutSpy).not.toHaveBeenCalled();
  });
});

describe('Legend', () => {
  it('lists each type once', () => {
    render(<Legend styles={buildTypeStyles(new Map([['x', 'X type']]))} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('selection', () => {
  const trio = {
    id: 't',
    name: 'T',
    entities: ['a', 'b', 'c', 'd'].map((k) => ({
      key: k,
      id: k,
      type: 'thing',
      typeLabel: 'Thing',
      name: k.toUpperCase(),
      attributes: {},
    })),
    relationships: [
      { key: 'r1', id: 'r1', source: 'a', destination: 'b', type: 'x', typeLabel: 'x' },
      { key: 'r2', id: 'r2', source: 'c', destination: 'a', type: 'x', typeLabel: 'x' },
      { key: 'r3', id: 'r3', source: 'b', destination: 'c', type: 'x', typeLabel: 'x' },
    ],
  } as unknown as World;

  const attr = (name: string) => screen.getByTestId('explorer-canvas').getAttribute(name);

  it('highlights the node and its neighbours, then clears on pane click and Escape', () => {
    render(<ExplorerCanvas world={trio} />);
    expect(screen.getByTestId('selection-status').textContent).toBe('No entity selected.');
    expect(attr('data-selected-key')).toBe('');

    fireEvent.click(screen.getByText('A'));
    expect(attr('data-selected-key')).toBe('a');
    expect(attr('data-highlighted-nodes')).toBe('3');
    expect(attr('data-highlighted-edges')).toBe('2');
    expect(screen.getByTestId('selection-status').textContent).toContain(
      'Selected A, 2 neighbours highlighted',
    );
    const nodes = screen
      .getByTestId('explorer-canvas')
      .querySelectorAll<HTMLElement>('.react-flow__node');
    expect(nodes.length).toBe(4);
    expect(
      [...nodes].filter((n) => n.classList.contains('dw-dimmed')).map((n) => n.dataset.id),
    ).toEqual(['d']);

    const pane = screen.getByTestId('explorer-canvas').querySelector('.react-flow__pane');
    if (!pane) throw new Error('pane missing');
    fireEvent.click(pane);
    expect(attr('data-selected-key')).toBe('');

    fireEvent.click(screen.getByText('D'));
    expect(attr('data-highlighted-nodes')).toBe('1');
    expect(screen.getByTestId('selection-status').textContent).toContain('0 neighbours');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(attr('data-selected-key')).toBe('');
    expect(attr('data-highlighted-nodes')).toBe('0');
  });
});

describe('ExplorerCanvas layout overrides', () => {
  const nodeEl = (key: string): HTMLElement => {
    const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"]`);
    if (!el) throw new Error(`no node ${key}`);
    return el;
  };
  const positionOf = (key: string): string => nodeEl(key).style.transform;

  /** d3-drag reads `event.view`, which jsdom's MouseEvent constructor does not accept. */
  function mouse(target: Element, type: string, x: number, y: number): void {
    const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
    Object.defineProperty(e, 'view', { value: window });
    fireEvent(target, e);
  }

  function drag(key: string, dx: number, dy: number): void {
    const el = nodeEl(key);
    mouse(el, 'mousedown', 10, 10);
    mouse(el, 'mousemove', 10 + dx / 2, 10 + dy / 2);
    mouse(el, 'mousemove', 10 + dx, 10 + dy);
    mouse(el, 'mouseup', 10 + dx, 10 + dy);
  }

  it('starts with Reset layout disabled', () => {
    render(<ExplorerCanvas world={world} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reset layout' }).disabled).toBe(
      true,
    );
  });

  it('keeps a dragged node where it was dropped and Reset layout restores the computed position', async () => {
    const repos = createInMemoryRepositories();
    const sample = {
      ...world,
      schemaVersion: 1,
      flowTypes: [],
      sourceLabel: 's',
      isSynthetic: true,
      entities: world.entities.map((e) => ({ ...e, attributes: {} })),
      relationships: world.relationships.map((r) => ({ ...r, attributes: {} })),
    } as unknown as World;
    await repos.worlds.createWorld(sample);
    render(<ExplorerCanvas world={sample} layouts={repos.layouts} />);
    const before = positionOf('a');
    act(() => {
      drag('a', 120, 80);
    });
    const reset = screen.getByRole<HTMLButtonElement>('button', { name: 'Reset layout' });
    await waitFor(() => {
      expect(reset.disabled).toBe(false);
    });
    expect(positionOf('a')).not.toBe(before);
    await waitFor(async () => {
      const stored = await repos.layouts.getLayout('w');
      expect(stored.ok && Object.keys(stored.value.positions)).toEqual(['a']);
    });
    fireEvent.click(reset);
    await waitFor(() => {
      expect(positionOf('a')).toBe(before);
    });
    expect(reset.disabled).toBe(true);
    await waitFor(async () => {
      const stored = await repos.layouts.getLayout('w');
      expect(stored.ok && stored.value.positions).toEqual({});
    });
  });

  it('rebases a drag onto a layout another device saved first', async () => {
    const repos = createInMemoryRepositories();
    const sample = {
      ...world,
      schemaVersion: 1,
      flowTypes: [],
      sourceLabel: 's',
      isSynthetic: true,
      entities: world.entities.map((e) => ({ ...e, attributes: {} })),
      relationships: world.relationships.map((r) => ({ ...r, attributes: {} })),
    } as unknown as World;
    await repos.worlds.createWorld(sample);
    render(<ExplorerCanvas world={sample} layouts={repos.layouts} />);
    await waitFor(async () => {
      expect((await repos.layouts.getLayout('w')).ok).toBe(true);
    });
    // Another device stores a move of b while this one still holds revision 0.
    await repos.layouts.applyLayout('w', { b: [7, 7] }, 0);
    act(() => {
      drag('a', 120, 80);
    });
    await waitFor(async () => {
      const now = await repos.layouts.getLayout('w');
      expect(now.ok && Object.keys(now.value.positions).sort()).toEqual(['a', 'b']);
    });
    const now = await repos.layouts.getLayout('w');
    expect(now.ok && now.value.positions.b).toEqual([7, 7]);
  });
});

describe('ExplorerCanvas restore previous layout', () => {
  const sample = {
    ...world,
    schemaVersion: 1,
    flowTypes: [],
    sourceLabel: 's',
    isSynthetic: true,
    entities: world.entities.map((e) => ({ ...e, attributes: {} })),
    relationships: world.relationships.map((r) => ({ ...r, attributes: {} })),
  } as unknown as World;

  async function stored() {
    const repos = createInMemoryRepositories();
    await repos.worlds.createWorld(sample);
    await repos.layouts.applyLayout('w', { a: [10, 10] }, 0);
    await repos.layouts.applyLayout('w', { a: [50, 50], b: [1, 1] }, 1);
    return repos;
  }

  it('is disabled until a previous layout exists', async () => {
    const repos = createInMemoryRepositories();
    await repos.worlds.createWorld(sample);
    render(<ExplorerCanvas world={sample} layouts={repos.layouts} />);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Restore previous layout' }).disabled,
    ).toBe(true);
  });

  it('asks first, names how many nodes differ, then saves the previous positions as a new revision', async () => {
    const repos = await stored();
    render(<ExplorerCanvas world={sample} layouts={repos.layouts} />);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Restore previous layout' });
    await waitFor(() => {
      expect(open.disabled).toBe(false);
    });
    fireEvent.click(open);
    const group = screen.getByTestId('restore-layout');
    expect(group.textContent).toContain('changes the position of 2 nodes');
    // Nothing is written before the confirmation.
    const before = await repos.layouts.getLayout('w');
    expect(before.ok && before.value.revision).toBe(2);
    fireEvent.click(within(group).getByRole('button', { name: 'Restore' }));
    await waitFor(async () => {
      const now = await repos.layouts.getLayout('w');
      expect(now.ok && now.value.positions).toEqual({ a: [10, 10] });
      expect(now.ok && now.value.revision).toBe(3);
    });
    expect((await screen.findByText('Previous layout restored.')).getAttribute('role')).toBe(
      'status',
    );
  });

  it('writes nothing on Cancel', async () => {
    const repos = await stored();
    render(<ExplorerCanvas world={sample} layouts={repos.layouts} />);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Restore previous layout' });
    await waitFor(() => {
      expect(open.disabled).toBe(false);
    });
    fireEvent.click(open);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('restore-layout')).toBeNull();
    const now = await repos.layouts.getLayout('w');
    expect(now.ok && now.value.revision).toBe(2);
  });

  it('reports "changed elsewhere" and writes nothing when the layout moved after loading', async () => {
    const repos = await stored();
    render(<ExplorerCanvas world={sample} layouts={repos.layouts} />);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Restore previous layout' });
    await waitFor(() => {
      expect(open.disabled).toBe(false);
    });
    // Another device saves after this one loaded.
    await repos.layouts.applyLayout('w', { b: [9, 9] }, 2);
    fireEvent.click(open);
    fireEvent.click(
      within(screen.getByTestId('restore-layout')).getByRole('button', { name: 'Restore' }),
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Layout changed elsewhere. Reload to merge.',
    );
    const now = await repos.layouts.getLayout('w');
    expect(now.ok && now.value.revision).toBe(3);
    expect(now.ok && now.value.positions).toEqual({ a: [50, 50], b: [9, 9] });
  });
});

describe('ExplorerCanvas keyboard and help', () => {
  it('selects a focused node with Enter and clears with Escape', () => {
    render(<ExplorerCanvas world={world} />);
    const canvas = screen.getByTestId('explorer-canvas');
    const node = canvas.querySelector<HTMLElement>('.react-flow__node');
    if (!node) throw new Error('no node');
    expect(node.getAttribute('tabindex')).toBe('0');
    expect(node.getAttribute('aria-label')).toMatch(/,/);
    node.focus();
    fireEvent.keyDown(node, { key: 'Enter' });
    expect(canvas.getAttribute('data-selected-key')).not.toBe('');
    fireEvent.keyDown(node, { key: 'Escape' });
    expect(canvas.getAttribute('data-selected-key')).toBe('');
  });

  it('clears the selection on Escape from a filter checkbox (it has no Escape behaviour)', () => {
    render(<ExplorerCanvas world={world} />);
    const canvas = screen.getByTestId('explorer-canvas');
    const node = canvas.querySelector<HTMLElement>('.react-flow__node');
    if (!node) throw new Error('no node');
    fireEvent.keyDown(node, { key: 'Enter' });
    const box = screen.getAllByRole('checkbox')[0];
    if (!box) throw new Error('no checkbox');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(canvas.getAttribute('data-selected-key')).toBe('');
  });

  it('help opens, closes with Escape, returns focus and keeps the selection', () => {
    render(<ExplorerCanvas world={world} />);
    const canvas = screen.getByTestId('explorer-canvas');
    const node = canvas.querySelector<HTMLElement>('.react-flow__node');
    if (!node) throw new Error('no node');
    fireEvent.keyDown(node, { key: 'Enter' });
    const button = screen.getByRole('button', { name: 'Keyboard help' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('group', { name: /help/i }).textContent).toContain('Enter');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
    expect(canvas.getAttribute('data-selected-key')).not.toBe('');
  });

  it('has no axe violations', async () => {
    const { container } = render(<ExplorerCanvas world={world} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard help' }));
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
