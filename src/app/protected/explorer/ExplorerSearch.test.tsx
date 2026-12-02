// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { World } from '../../../core/model/types';

const setCenter = vi.hoisted(() => vi.fn());
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), setCenter }),
  };
});

import { ExplorerCanvas } from './ExplorerCanvas';
import { SEARCH_DEBOUNCE_MS } from './ExplorerSearch';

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
  vi.useFakeTimers();
  setCenter.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const world = {
  id: 'w',
  name: 'W',
  entities: [
    { key: 'sup-1', type: 'supplier', typeLabel: 'Supplier', name: 'Acme Steel', attributes: {} },
    { key: 'fac-1', type: 'factory', typeLabel: 'Factory', name: 'Beta Works', attributes: {} },
  ],
  relationships: [],
} as unknown as World;

function type(text: string) {
  fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: text } });
  act(() => {
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
  });
}
const selected = () => screen.getByTestId('explorer-canvas').getAttribute('data-selected-key');

describe('ExplorerSearch', () => {
  it('waits for the debounce, then lists matches', () => {
    render(<ExplorerCanvas world={world} />);
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'ACME' } });
    expect(screen.queryByRole('list', { name: 'Search results' })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    const list = screen.getByRole('list', { name: 'Search results' });
    expect(list.textContent).toContain('Acme Steel');
    expect(list.textContent).not.toContain('Beta Works');
  });

  it('matches by key and type', () => {
    render(<ExplorerCanvas world={world} />);
    type('fac-1');
    expect(screen.getByRole('button', { name: /Beta Works/ })).toBeTruthy();
    type('supplier');
    expect(screen.getByRole('button', { name: /Acme Steel/ })).toBeTruthy();
  });

  it('shows a no-results message', () => {
    render(<ExplorerCanvas world={world} />);
    type('zzz');
    expect(screen.queryByRole('list', { name: 'Search results' })).toBeNull();
    expect(
      screen.getAllByRole('status').some((s) => s.textContent === 'No entities match "zzz".'),
    ).toBe(true);
  });

  it('choosing a result selects the node and centres on it', () => {
    render(<ExplorerCanvas world={world} />);
    type('beta');
    fireEvent.click(screen.getByRole('button', { name: /Beta Works/ }));
    expect(selected()).toBe('fac-1');
    expect(setCenter).toHaveBeenCalledTimes(1);
    const [x, y, opts] = setCenter.mock.calls[0] as [number, number, { zoom: number }];
    expect(Number.isFinite(x)).toBe(true);
    expect(Number.isFinite(y)).toBe(true);
    expect(opts.zoom).toBeGreaterThanOrEqual(1);
  });

  it('Escape inside the search input keeps the selection', () => {
    render(<ExplorerCanvas world={world} />);
    type('acme');
    fireEvent.click(screen.getByRole('button', { name: /Acme Steel/ }));
    expect(selected()).toBe('sup-1');
    fireEvent.keyDown(screen.getByLabelText('Search entities'), { key: 'Escape' });
    expect(selected()).toBe('sup-1');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(selected()).toBe('');
  });
});
