// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildGraph } from '../../../core/graph';
import type { Entity } from '../../../core/model/types';
import { EntityInspector } from './EntityInspector';
import {
  buildInspectorModel,
  disruptHref,
  inspectorActions,
  type InspectorActionInput,
} from './inspectorModel';

afterEach(cleanup);

const ent = (key: string): Entity => ({
  key,
  type: 't',
  typeLabel: 'Type',
  name: key,
  attributes: {},
});

function model(key: string) {
  const built = buildGraph({ entities: [ent(key)], relationships: [] });
  if (!built.ok) throw new Error('bad');
  const m = buildInspectorModel(built.value.index, key);
  if (!m) throw new Error('missing');
  return m;
}

const CREATE = 'Create provenance record for this entity';
const noop = vi.fn();

function createButton() {
  return screen.getByRole<HTMLButtonElement>('button', { name: CREATE });
}

function expectReason(button: HTMLElement, text: RegExp) {
  const id = button.getAttribute('aria-describedby');
  if (id === null) throw new Error('no aria-describedby');
  expect(document.getElementById(id)?.textContent).toMatch(text);
}

describe('inspectorActions', () => {
  const base: InspectorActionInput = {
    worldStatus: 'ready',
    selectedKey: 'a',
    hidden: false,
    canCreateRecord: true,
  };
  it('enables both when everything is available', () => {
    const r = inspectorActions({ ...base, worldStatus: 'ready' });
    expect(r.disrupt).toEqual({ enabled: true, message: null });
    expect(r.createRecord).toEqual({ enabled: true, message: null });
  });
  it('disables both for each blocking condition', () => {
    for (const input of [
      { ...base, worldStatus: 'none' },
      { ...base, worldStatus: 'loading' },
      { ...base, worldStatus: 'error' },
      { ...base, selectedKey: null },
      { ...base, hidden: true },
    ] satisfies InspectorActionInput[]) {
      const r = inspectorActions(input);
      expect(r.disrupt.enabled).toBe(false);
      expect(r.createRecord.enabled).toBe(false);
      expect(r.disrupt.message).toBeTruthy();
    }
  });
  it('disables only create when no handler exists', () => {
    const r = inspectorActions({ ...base, canCreateRecord: false });
    expect(r.disrupt.enabled).toBe(true);
    expect(r.createRecord.message).toBe(
      'Provenance records are not available yet in this version.',
    );
  });
  it('encodes keys in the disrupt target', () => {
    expect(disruptHref('a&b#c/d')).toBe('/app/scenarios?entity=a%26b%23c%2Fd');
    expect(disruptHref('__proto__')).toBe('/app/scenarios?entity=__proto__');
  });
});

describe('EntityInspector actions', () => {
  it.each(['a&b', 'x#y', 'p/q', '__proto__', 'sp ace'])('links Disrupt for %s', (key) => {
    render(
      <EntityInspector model={model(key)} onSelect={vi.fn()} onCreateProvenanceRecord={noop} />,
    );
    const link = screen.getByRole('link', { name: 'Disrupt this entity' });
    expect(link.getAttribute('href')).toBe(`/app/scenarios?entity=${encodeURIComponent(key)}`);
    const url = new URL(link.getAttribute('href') ?? '', 'http://x');
    expect(url.pathname).toBe('/app/scenarios');
    expect(url.searchParams.get('entity')).toBe(key);
  });

  it('calls the create handler with the entity key', () => {
    const onCreate = vi.fn();
    render(
      <EntityInspector model={model('a')} onSelect={vi.fn()} onCreateProvenanceRecord={onCreate} />,
    );
    expect(createButton().disabled).toBe(false);
    fireEvent.click(createButton());
    expect(onCreate).toHaveBeenCalledWith('a');
  });

  it('disables create with an honest message when no handler exists', () => {
    render(<EntityInspector model={model('a')} onSelect={vi.fn()} />);
    expect(createButton().disabled).toBe(true);
    expectReason(createButton(), /not available yet in this version/);
    expect(screen.getByRole('link', { name: 'Disrupt this entity' })).toBeTruthy();
  });

  it('disables both when the entity is hidden by a filter', () => {
    render(
      <EntityInspector
        model={model('a')}
        onSelect={vi.fn()}
        isHidden={() => true}
        onCreateProvenanceRecord={noop}
      />,
    );
    expect(createButton().disabled).toBe(true);
    expectReason(createButton(), /hidden by a filter/);
    const disrupt = screen.getByRole('button', { name: 'Disrupt this entity' });
    expect((disrupt as HTMLButtonElement).disabled).toBe(true);
    expectReason(disrupt, /hidden by a filter/);
  });

  it.each([
    ['loading', /still loading/],
    ['error', /could not be loaded/],
    ['none', /Load a world/],
  ] as const)('disables both while world is %s', (worldStatus, re) => {
    render(
      <EntityInspector
        model={model('a')}
        onSelect={vi.fn()}
        worldStatus={worldStatus}
        onCreateProvenanceRecord={noop}
      />,
    );
    expect(createButton().disabled).toBe(true);
    expectReason(createButton(), re);
    expectReason(screen.getByRole('button', { name: 'Disrupt this entity' }), re);
  });

  it('disables both when nothing is selected', () => {
    render(<EntityInspector model={null} onSelect={vi.fn()} onCreateProvenanceRecord={noop} />);
    expect(createButton().disabled).toBe(true);
    expectReason(createButton(), /Select an entity/);
    expectReason(screen.getByRole('button', { name: 'Disrupt this entity' }), /Select an entity/);
  });

  it('never mentions a wallet in any state', () => {
    const states = [
      <EntityInspector key="1" model={model('a')} onSelect={vi.fn()} />,
      <EntityInspector
        key="2"
        model={model('a')}
        onSelect={vi.fn()}
        onCreateProvenanceRecord={noop}
      />,
      <EntityInspector key="3" model={model('a')} onSelect={vi.fn()} isHidden={() => true} />,
      <EntityInspector key="4" model={model('a')} onSelect={vi.fn()} worldStatus="loading" />,
      <EntityInspector key="5" model={model('a')} onSelect={vi.fn()} worldStatus="error" />,
      <EntityInspector key="6" model={null} onSelect={vi.fn()} />,
    ];
    for (const s of states) {
      const { container, unmount } = render(s);
      expect(container.textContent).not.toMatch(/wallet/i);
      expect(container.innerHTML).not.toMatch(/wallet/i);
      unmount();
    }
  });

  it('has no axe violations when disabled or enabled', async () => {
    for (const el of [
      <EntityInspector key="1" model={model('a')} onSelect={vi.fn()} />,
      <EntityInspector
        key="2"
        model={model('a')}
        onSelect={vi.fn()}
        onCreateProvenanceRecord={noop}
      />,
      <EntityInspector key="3" model={null} onSelect={vi.fn()} />,
    ]) {
      const { container, unmount } = render(el);
      expect((await axe.run(container)).violations).toEqual([]);
      unmount();
    }
  });
});
