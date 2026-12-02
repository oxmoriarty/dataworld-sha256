// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { World } from '../../../core/model/types';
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
