// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { World } from '../../../core/model/types';
import { createInMemoryRepositories } from '../../../adapters/memory/memoryRepositories';
import { ExplorerCanvas, MINIMAP_MAX_NODES } from './ExplorerCanvas';
import { Legend } from './Legend';
import { buildTypeStyles } from './palette';
import { LABEL_ZOOM_THRESHOLD, labelsVisibleAt } from './RelationshipEdge';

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
    { key: 'a', id: 'a', type: 'supplier', typeLabel: 'Supplier', name: 'Alpha' },
    { key: 'b', id: 'b', type: 'factory', typeLabel: 'Factory', name: 'Beta' },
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
    })),
    relationships: [],
  } as unknown as World;
}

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
});
