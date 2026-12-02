// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildGraph } from '../../../core/graph';
import type { Entity, Relationship } from '../../../core/model/types';
import { EntityInspector } from './EntityInspector';
import { buildInspectorModel } from './inspectorModel';

afterEach(cleanup);

const PAYLOAD = '<img src=x onerror="window.__xss=1">';
const ent = (key: string, extra: Partial<Entity> = {}): Entity => ({
  key,
  type: 't',
  typeLabel: 'Type',
  name: key,
  attributes: {},
  ...extra,
});
const rel = (key: string, source: string, destination: string): Relationship => ({
  key,
  type: 'supplies',
  typeLabel: 'supplies',
  source,
  destination,
  attributes: {},
});

function model(entities: Entity[], relationships: Relationship[], key: string) {
  const built = buildGraph({ entities, relationships });
  if (!built.ok) throw new Error('bad');
  const m = buildInspectorModel(built.value.index, key);
  if (!m) throw new Error('missing');
  return m;
}

describe('EntityInspector', () => {
  it('renders hostile strings as text', () => {
    const attrs = Object.create(null) as Record<string, string>;
    attrs[PAYLOAD] = PAYLOAD;
    const m = model(
      [
        ent('a', { name: PAYLOAD, description: PAYLOAD, attributes: attrs }),
        ent('b', { name: PAYLOAD }),
      ],
      [rel('r1', 'a', 'b')],
      'a',
    );
    const { container } = render(<EntityInspector model={m} onSelect={vi.fn()} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText(PAYLOAD).length).toBeGreaterThan(3);
  });

  it('shows empty states, and row click selects the other entity', () => {
    const onSelect = vi.fn();
    const m = model([ent('a'), ent('b')], [rel('r1', 'a', 'b')], 'a');
    render(<EntityInspector model={m} onSelect={onSelect} />);
    expect(screen.getAllByTestId('empty-state').length).toBeGreaterThanOrEqual(4);
    const out = screen.getByRole('list', { name: 'Outgoing relationships' });
    expect(within(out).getByText('supplies')).toBeTruthy();
    fireEvent.click(within(out).getByRole('button', { name: /b/ }));
    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('collapses lists over 25 rows with show all', () => {
    const others = Array.from({ length: 30 }, (_, i) => ent(`n${String(i).padStart(2, '0')}`));
    const rels = others.map((o) => rel(`r-${o.key}`, 'hub', o.key));
    const m = model([ent('hub'), ...others], rels, 'hub');
    render(<EntityInspector model={m} onSelect={vi.fn()} />);
    const list = () => screen.getByRole('list', { name: 'Outgoing relationships' });
    expect(within(list()).getAllByRole('listitem')).toHaveLength(25);
    fireEvent.click(
      within(list().closest('section') ?? document.body).getByRole('button', {
        name: 'Show all 30',
      }),
    );
    expect(within(list()).getAllByRole('listitem')).toHaveLength(30);
  });

  it('collapses attributes and connected entities over 25 rows', () => {
    const others = Array.from({ length: 30 }, (_, i) => ent(`n${String(i).padStart(2, '0')}`));
    const attrs = Object.fromEntries(others.map((o) => [`attr-${o.key}`, 'v']));
    const hub = ent('hub', { attributes: attrs });
    const m = model(
      [hub, ...others],
      others.map((o) => rel(`r-${o.key}`, 'hub', o.key)),
      'hub',
    );
    render(<EntityInspector model={m} onSelect={vi.fn()} />);
    for (const name of ['Attributes', 'Connected entities']) {
      const list = () => screen.getByRole('list', { name });
      expect(within(list()).getAllByRole('listitem')).toHaveLength(25);
      fireEvent.click(
        within(list().closest('section') ?? document.body).getByRole('button', {
          name: 'Show all 30',
        }),
      );
      expect(within(list()).getAllByRole('listitem')).toHaveLength(30);
    }
  });

  it('moves focus to the heading after a row selection and resets collapse', () => {
    const others = Array.from({ length: 30 }, (_, i) => ent(`n${String(i).padStart(2, '0')}`));
    const rels = others.map((o) => rel(`r-${o.key}`, 'hub', o.key));
    const entities = [ent('hub'), ...others];
    const hub = model(entities, rels, 'hub');
    const n0 = model(entities, rels, 'n00');
    const { rerender } = render(<EntityInspector model={hub} onSelect={vi.fn()} />);
    const [showAll] = screen.getAllByRole('button', { name: 'Show all 30' });
    if (!showAll) throw new Error('no show all button');
    fireEvent.click(showAll);
    const row = within(screen.getByRole('list', { name: 'Connected entities' })).getAllByRole(
      'button',
    )[0];
    if (!row) throw new Error('no row');
    row.focus();
    fireEvent.click(row);
    rerender(<EntityInspector model={n0} onSelect={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'n00' }));
    rerender(<EntityInspector model={hub} onSelect={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /Show all/ }).length).toBeGreaterThan(0);
  });

  it('disables rows for entities hidden by a filter', () => {
    const onSelect = vi.fn();
    const m = model([ent('a'), ent('b')], [rel('r1', 'a', 'b')], 'a');
    render(<EntityInspector model={m} onSelect={onSelect} isHidden={(k) => k === 'b'} />);
    const btn = within(screen.getByRole('list', { name: 'Connected entities' })).getByRole(
      'button',
    );
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.textContent).toContain('hidden by filter');
  });

  it('has no axe violations', async () => {
    const m = model([ent('a'), ent('b')], [rel('r1', 'a', 'b')], 'a');
    const { container } = render(<EntityInspector model={m} onSelect={vi.fn()} />);
    const res = await axe.run(container);
    expect(res.violations).toEqual([]);
  });
});
