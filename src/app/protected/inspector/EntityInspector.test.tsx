// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildGraph } from '../../../core/graph';
import type { Entity, ProvenanceEvent, Relationship } from '../../../core/model/types';
import { computeScenarioResult } from '../../../core/simulation';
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

describe('EntityInspector scenario section', () => {
  const entities = [ent('s1'), ent('d'), ent('x'), ent('y'), ent('s2')];
  const rels = [
    rel('r1', 's1', 'd'),
    rel('r2', 'd', 'x'),
    rel('r3', 'x', 'y'),
    rel('r4', 's2', 'y'),
  ];
  const modelWith = (key: string) => {
    const built = buildGraph({ entities, relationships: rels });
    if (!built.ok) throw new Error('bad');
    const result = computeScenarioResult(built.value.index, ['d'], ['supplies']);
    const m = buildInspectorModel(built.value.index, key, result);
    if (!m) throw new Error('missing');
    return m;
  };

  it('shows role, disrupting entity and the shortest path for an affected entity', async () => {
    const { container } = render(<EntityInspector model={modelWith('y')} onSelect={vi.fn()} />);
    expect(screen.getByTestId('inspector-role').textContent).toBe('Affected');
    expect(screen.getByTestId('inspector-disrupting').textContent).toBe('d');
    expect(screen.getByTestId('inspector-path').getAttribute('data-path-keys')).toBe('d,x,y');
    expect(screen.getByTestId('inspector-retains').textContent).toContain('Still has a path');
    expect(screen.getByText('Shortest dependency path (2 hops)')).toBeTruthy();
    const r = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });

  it('shows the disrupted and unaffected roles', () => {
    render(<EntityInspector model={modelWith('d')} onSelect={vi.fn()} />);
    expect(screen.getByTestId('inspector-role').textContent).toBe('Disrupted');
    expect(screen.queryByTestId('inspector-path')).toBeNull();
    cleanup();
    render(<EntityInspector model={modelWith('s1')} onSelect={vi.fn()} />);
    expect(screen.getByTestId('inspector-role').textContent).toBe('Not affected');
  });

  it('selects a disrupting entity from the list', () => {
    const onSelect = vi.fn();
    render(<EntityInspector model={modelWith('x')} onSelect={onSelect} />);
    fireEvent.click(within(screen.getByTestId('inspector-disrupting')).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith('d');
  });
});

describe('EntityInspector provenance section', () => {
  const stored = (id: string, entityKey: string, withTx = false): ProvenanceEvent => ({
    id,
    type: 'entity_state_change',
    worldId: 'w',
    entityKey,
    schemaVersion: 1,
    canonicalJson: '{}',
    salt: `0x${'11'.repeat(32)}`,
    eventHash: `0x${id.repeat(64).slice(0, 64)}`,
    createdAt: 1_700_000_000 + Number(id),
    transactions: withTx
      ? [
          {
            id: `t${id}`,
            txHash: `0x${'22'.repeat(32)}`,
            chainId: 84532,
            contract: `0x${'33'.repeat(20)}`,
            submitter: `0x${'44'.repeat(20)}`,
            submittedAt: 1_700_000_100,
            receipt: 'pending',
          },
        ]
      : [],
    verifications: [],
  });
  const m = () => model([ent('a'), ent('b')], [rel('r1', 'a', 'b')], 'a');

  it('says the records are not loaded when the caller did not supply them', () => {
    render(<EntityInspector model={m()} onSelect={vi.fn()} />);
    expect(
      screen.getByRole('heading', { name: 'Provenance records' }).closest('section')?.textContent,
    ).toMatch(/not loaded for this view/);
  });

  it('shows loading and error states', () => {
    const { rerender } = render(
      <EntityInspector model={m()} onSelect={vi.fn()} provenance={{ status: 'loading' }} />,
    );
    expect(screen.getByText('Loading records')).toBeTruthy();
    rerender(<EntityInspector model={m()} onSelect={vi.fn()} provenance={{ status: 'error' }} />);
    expect(screen.getByRole('alert').textContent).toBe('Could not load the provenance records.');
  });

  it("lists only this entity's records, newest first, with derived status and a link", () => {
    render(
      <EntityInspector
        model={m()}
        onSelect={vi.fn()}
        provenance={{
          status: 'ready',
          failedCount: 0,
          events: [stored('1', 'a'), stored('2', 'a', true), stored('3', 'b')],
        }}
      />,
    );
    const rows = screen.getAllByTestId('inspector-record');
    expect(rows.map((r) => within(r).getByTestId('status-chip').textContent)).toEqual([
      'Submitted',
      'Local only',
    ]);
    const first = rows[0];
    if (!first) throw new Error('no rows');
    expect(within(first).getByRole('link').getAttribute('href')).toBe('/app/provenance#event-2');
  });

  it('has an explicit empty state, and warns about records that failed their check', () => {
    render(
      <EntityInspector
        model={m()}
        onSelect={vi.fn()}
        provenance={{ status: 'ready', failedCount: 1, events: [stored('3', 'b')] }}
      />,
    );
    expect(screen.getByText('No provenance records for this entity.')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('1 record failed its integrity check.');
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <EntityInspector
        model={m()}
        onSelect={vi.fn()}
        provenance={{ status: 'ready', failedCount: 0, events: [stored('2', 'a', true)] }}
      />,
    );
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
