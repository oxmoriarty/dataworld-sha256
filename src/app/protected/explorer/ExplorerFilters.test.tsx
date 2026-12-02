// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { World } from '../../../core/model/types';
import { ExplorerCanvas } from './ExplorerCanvas';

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
    { key: 'c', id: 'c', type: 'factory', typeLabel: 'Factory', name: 'Gamma', attributes: {} },
  ],
  relationships: [
    { key: 'r1', id: 'r1', source: 'a', destination: 'b', type: 'supplies', typeLabel: 'supplies' },
    { key: 'r2', id: 'r2', source: 'b', destination: 'c', type: 'feeds', typeLabel: 'feeds' },
  ],
} as unknown as World;

const counts = () => screen.getByTestId('canvas-counts').textContent;

describe('ExplorerFilters', () => {
  it('shows per-type totals in labelled groups', () => {
    render(<ExplorerCanvas world={world} />);
    const entities = screen.getByRole('group', { name: 'Entity types' });
    expect(within(entities).getByLabelText('Factory (2)')).toBeTruthy();
    expect(within(entities).getByLabelText('Supplier (1)')).toBeTruthy();
    const rels = screen.getByRole('group', { name: 'Relationship types' });
    expect(within(rels).getByLabelText('feeds (1)')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Show all' }).disabled).toBe(true);
  });

  it('hiding an entity type removes its nodes and touching edges, and Show all restores', () => {
    render(<ExplorerCanvas world={world} />);
    fireEvent.click(screen.getByLabelText('Supplier (1)'));
    expect(counts()).toContain('Showing 2 entities and 1 relationships.');
    expect(counts()).toContain('Filtered from 3 entities and 2 relationships');
    expect(screen.getByText('hidden')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(counts()).toContain('Showing 3 entities and 2 relationships.');
    expect(counts()).not.toContain('Filtered');
    expect(screen.getByLabelText<HTMLInputElement>('Supplier (1)').checked).toBe(true);
  });

  it('hiding a relationship type keeps every node', () => {
    render(<ExplorerCanvas world={world} />);
    fireEvent.click(screen.getByLabelText('feeds (1)'));
    expect(counts()).toContain('Showing 3 entities and 1 relationships.');
  });

  it('clears the selection when its entity type is hidden', () => {
    render(<ExplorerCanvas world={world} />);
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Alpha' } });
    return vi.waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: /Alpha/ }));
      expect(screen.getByTestId('selection-status').textContent).toContain('Selected Alpha');
      fireEvent.click(screen.getByLabelText('Supplier (1)'));
      expect(screen.getByTestId('selection-status').textContent).toBe('No entity selected.');
    });
  });

  it('highlight counts only visible neighbours and Escape works after a checkbox click', () => {
    render(<ExplorerCanvas world={world} />);
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'Beta' } });
    return vi.waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
      const status = () => screen.getByTestId('selection-status').textContent;
      expect(status()).toContain('2 neighbours');
      fireEvent.click(screen.getByLabelText('feeds (1)'));
      expect(status()).toContain('1 neighbour highlighted');
      expect(screen.getByTestId('explorer-canvas').dataset.highlightedEdges).toBe('1');
      const box = screen.getByLabelText('supplies (1)');
      box.focus();
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(status()).toBe('No entity selected.');
    });
  });
});
