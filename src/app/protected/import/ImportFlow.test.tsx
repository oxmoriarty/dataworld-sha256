// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCsvText, type ParseOptions } from '../../../adapters/csv/parseCsv';
import type { FileParseResult } from '../../../adapters/csv/parseInWorker';
import { sniffText } from '../../../adapters/csv/guards';
import { createInMemoryRepositories } from '../../../adapters/memory/memoryRepositories';
import { err, unavailable } from '../../../core/result';
import type { World } from '../../../core/model/types';
import type { WorldRepository } from '../../../services/repositories';
import type { RetainResult, SourceFileStore } from '../../../services/storage/types';
import { createFakeCloudWithFiles, TEST_USER } from '../../../testing/fakeCloud';
import { ImportFlow, type ParseFile } from './ImportFlow';

afterEach(cleanup);

const ENTITIES = 'id,type,name,region\na,Supplier,Alpha,N\nb,Factory,Beta,S\nc,Retail,Gamma,E\n';
const RELATIONSHIPS = 'source id,destination id,relationship type\na,b,supplies\nb,c,delivers\n';
const EDGES =
  'from,to,from type,to type,kind\na,b,Supplier,Factory,supplies\nb,c,Factory,Retail,delivers\n';

const csv = (text: string, name = 'file.csv'): File => new File([text], name, { type: 'text/csv' });

function readText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(new Error('read failed'));
    };
    reader.readAsText(file);
  });
}

/** Stand-in for the worker adapter: the real guard sniff and the real parser, without a Worker. */
const parseFile: ParseFile = async (file, options: ParseOptions): Promise<FileParseResult> => {
  const text = await readText(file);
  const bytes = new TextEncoder().encode(text.slice(0, 4096));
  const guard = sniffText(bytes, true);
  if (!guard.ok) return guard;
  return parseCsvText(text, options);
};

function setup(overrides: { repository?: WorldRepository; parse?: ParseFile } = {}) {
  const repositories = createInMemoryRepositories();
  const repository = overrides.repository ?? repositories.worlds;
  const parse = vi.fn(overrides.parse ?? parseFile);
  const onCommitted = vi.fn();
  let n = 0;
  render(
    <ImportFlow
      repository={repository}
      parseFile={parse}
      newId={() => `world-${String(++n)}`}
      onCommitted={onCommitted}
    />,
  );
  return { user: userEvent.setup(), repositories, repository, parse, onCommitted };
}

type User = ReturnType<typeof userEvent.setup>;

async function chooseA(user: User, entities = ENTITIES, relationships = RELATIONSHIPS) {
  await user.upload(screen.getByLabelText('Entities file (CSV)'), csv(entities, 'entities.csv'));
  await screen.findByRole('group', { name: 'Map entities file columns' });
  await user.upload(
    screen.getByLabelText('Relationships file (CSV)'),
    csv(relationships, 'relationships.csv'),
  );
  await screen.findByRole('group', { name: 'Map relationships file columns' });
}

async function suggestAll(user: User) {
  for (const button of screen.getAllByRole('button', { name: 'Use suggested mapping' })) {
    await user.click(button);
  }
}

const group = (name: string) => within(screen.getByRole('group', { name }));
const count = (label: string) =>
  within(screen.getByLabelText('Import counts')).getByText(label).nextElementSibling?.textContent;
const confirmButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: /Confirm import|Creating world/ });

const flowBox = (type: string) =>
  within(screen.getByRole('group', { name: 'Flow types' })).getByRole<HTMLInputElement>(
    'checkbox',
    {
      name: type,
    },
  );
const flowBoxes = () =>
  within(screen.getByRole('group', { name: 'Flow types' }))
    .queryAllByRole('checkbox')
    .map((b) => b.getAttribute('aria-label') ?? b.parentElement?.textContent ?? '');

async function nameWorld(user: User, name = 'Test world') {
  await user.type(screen.getByLabelText('World name'), name);
}

async function ready(user: User) {
  await chooseA(user);
  await suggestAll(user);
  await nameWorld(user);
}

describe('mode selection', () => {
  it('shows the two file pickers for Mode A and one for Mode B', async () => {
    const { user } = setup();
    expect(screen.getByRole('radio', { name: /Mode A/ })).toHaveProperty('checked', true);
    expect(screen.getByLabelText('Entities file (CSV)')).toBeTruthy();
    expect(screen.getByLabelText('Relationships file (CSV)')).toBeTruthy();
    expect(screen.queryByLabelText('Edges file (CSV)')).toBeNull();
    await user.click(screen.getByRole('radio', { name: /Mode B/ }));
    expect(screen.getByLabelText('Edges file (CSV)')).toBeTruthy();
    expect(screen.queryByLabelText('Entities file (CSV)')).toBeNull();
    expect(screen.queryByLabelText('Relationships file (CSV)')).toBeNull();
  });

  it('keeps files and mapping when switching modes and back', async () => {
    const { user } = setup();
    await chooseA(user);
    await suggestAll(user);
    await user.click(screen.getByRole('radio', { name: /Mode B/ }));
    await user.click(screen.getByRole('radio', { name: /Mode A/ }));
    expect(screen.getByText('Selected: entities.csv')).toBeTruthy();
    expect(group('Map entities file columns').getByLabelText('id (required)')).toHaveProperty(
      'value',
      '0',
    );
  });
});

describe('column mapping', () => {
  it('lists the source columns, shows suggestions, and applies them only on request', async () => {
    const { user } = setup();
    await chooseA(user);
    const entities = group('Map entities file columns');
    const id = entities.getByLabelText<HTMLSelectElement>('id (required)');
    expect(id.value).toBe('');
    expect(
      within(id)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Not mapped', 'id', 'type', 'name', 'region']);
    expect(entities.getByText('Suggested column: id')).toBeTruthy();
    await user.click(entities.getByRole('button', { name: 'Use suggested mapping' }));
    expect(id.value).toBe('0');
    expect(entities.getByLabelText<HTMLSelectElement>('name (optional)').value).toBe('2');
  });

  it('lets the user correct a suggestion', async () => {
    const { user } = setup();
    await chooseA(user);
    const entities = group('Map entities file columns');
    await user.click(entities.getByRole('button', { name: 'Use suggested mapping' }));
    await user.selectOptions(entities.getByLabelText('name (optional)'), '3');
    expect(entities.getByLabelText<HTMLSelectElement>('name (optional)').value).toBe('3');
  });

  it('blocks confirmation while required fields are unmapped and lists them', async () => {
    const { user } = setup();
    await chooseA(user);
    await nameWorld(user);
    expect(
      screen
        .getAllByRole('alert')
        .map((a) => a.textContent)
        .join(' '),
    ).toContain('Not mapped: id, type.');
    expect(
      screen
        .getAllByRole('alert')
        .map((a) => a.textContent)
        .join(' '),
    ).toContain('Not mapped: source id, destination id.');
    expect(confirmButton().disabled).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull();
  });

  it('blocks one column mapped to two required fields', async () => {
    const { user } = setup();
    await chooseA(user);
    await suggestAll(user);
    await nameWorld(user);
    expect(confirmButton().disabled).toBe(false);
    const entities = group('Map entities file columns');
    await user.selectOptions(entities.getByLabelText('type (required)'), '0');
    expect(
      screen.getByText('One column cannot be mapped to more than one required field: id, type.', {
        exact: false,
      }),
    ).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
    await user.selectOptions(entities.getByLabelText('type (required)'), '1');
    expect(confirmButton().disabled).toBe(false);
  });

  it('removes a column from the attributes when it becomes a field', async () => {
    const { user } = setup();
    await chooseA(user);
    const entities = group('Map entities file columns');
    await user.click(entities.getByRole('checkbox', { name: 'region' }));
    expect(entities.getByRole<HTMLInputElement>('checkbox', { name: 'region' }).checked).toBe(true);
    await user.selectOptions(entities.getByLabelText('description (optional)'), '3');
    const box = entities.getByRole<HTMLInputElement>('checkbox', { name: 'region' });
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
  });

  it('re-reads the file without a header row and offers generated column names', async () => {
    const { user, parse } = setup();
    await user.upload(screen.getByLabelText('Entities file (CSV)'), csv(ENTITIES, 'entities.csv'));
    await screen.findByRole('group', { name: 'Map entities file columns' });
    await user.click(screen.getByRole('checkbox', { name: 'First row is a header' }));
    await waitFor(() => {
      expect(parse).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ header: false }),
      );
    });
    await waitFor(() => {
      expect(
        within(group('Map entities file columns').getByLabelText('id (required)')).getByRole(
          'option',
          {
            name: 'column_1',
          },
        ),
      ).toBeTruthy();
    });
  });
});

describe('preview', () => {
  it('shows a preview with the engine counts and says no world exists yet', async () => {
    const { user, repositories } = setup();
    await chooseA(user);
    await suggestAll(user);
    expect(screen.getByRole('heading', { name: 'Preview' })).toBeTruthy();
    expect(screen.getByText(/No world has been created yet/)).toBeTruthy();
    expect(count('Entities accepted')).toBe('3');
    expect(count('Relationships accepted')).toBe('2');
    expect(count('Entity types')).toBe('3');
    expect(count('Relationship types')).toBe('2');
    expect(count('Rows skipped')).toBe('0');
    expect(count('Errors')).toBe('0');
    expect(screen.getByText('Entities file: first 3 of 3 data rows')).toBeTruthy();
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('No issues found.')).toBeTruthy();
    const listed = await repositories.worlds.listWorlds();
    expect(listed.ok && listed.value).toEqual([]);
  });

  it('previews at most 20 rows and says how many there are', async () => {
    const { user } = setup();
    const rows = Array.from({ length: 30 }, (_, i) => `e${String(i)},T,N${String(i)}`).join('\n');
    await chooseA(user, `id,type,name\n${rows}\n`, 'source id,destination id\ne0,e1\n');
    await suggestAll(user);
    expect(screen.getByText('Entities file: first 20 of 30 data rows')).toBeTruthy();
    expect(count('Entities accepted')).toBe('30');
  });

  it('works in Mode B from one edge file', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('radio', { name: /Mode B/ }));
    await user.upload(screen.getByLabelText('Edges file (CSV)'), csv(EDGES, 'edges.csv'));
    const edges = await screen.findByRole('group', { name: 'Map edges file columns' });
    await user.click(within(edges).getByRole('button', { name: 'Use suggested mapping' }));
    expect(count('Entities accepted')).toBe('3');
    expect(count('Relationships accepted')).toBe('2');
  });
});

describe('issue table', () => {
  const BAD_ENTITIES =
    'id,type,name\na,Supplier,Alpha\n,Factory,Beta\nb,Retail,Gamma\nc,Retail,Delta\n';
  const REL = 'source id,destination id\na,b\n';

  it('shows errors and warnings with severity, CSV row, column and fixed messages', async () => {
    const { user } = setup();
    await chooseA(user, BAD_ENTITIES, REL);
    await suggestAll(user);
    const table = screen.getByRole('table', { name: /Issues/ });
    const rows = within(table).getAllByRole('row').slice(1);
    const text = rows.map((r) => r.textContent);
    expect(text).toContain('ErrorEntities3idThe id is empty.');
    expect(
      text.some(
        (t) => t.startsWith('WarningEntities5') && t.includes('not used by any relationship'),
      ),
    ).toBe(true);
    expect(within(table).getAllByText('Error').length).toBeGreaterThan(0);
    expect(within(table).getAllByText('Warning').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Import is blocked until the errors are fixed or invalid rows are skipped.'),
    ).toBeTruthy();
    await nameWorld(user);
    expect(confirmButton().disabled).toBe(true);
  });

  it('skip invalid rows unblocks the import and reports the skipped count', async () => {
    const { user } = setup();
    await chooseA(user, BAD_ENTITIES, REL);
    await suggestAll(user);
    await nameWorld(user);
    await user.click(screen.getByRole('checkbox', { name: /Skip invalid rows/ }));
    expect(count('Rows skipped')).toBe('1');
    expect(count('Entities accepted')).toBe('3');
    expect(confirmButton().disabled).toBe(false);
  });

  it('never echoes file values into the messages', async () => {
    const { user } = setup();
    const secret = 'SECRET-VALUE-<b>x</b>';
    await chooseA(
      user,
      `id,type,name\n${secret},A,one\n${secret},B,two\n`,
      `source id,destination id\n${secret},nowhere\n`,
    );
    await suggestAll(user);
    const table = screen.getByRole('table', { name: /Issues/ });
    expect(table.textContent).not.toContain('SECRET-VALUE');
    expect(table.querySelector('b')).toBeNull();
  });
});

async function errorPanel(): Promise<HTMLElement> {
  const title = await screen.findByText('This file could not be imported.');
  const panel = title.closest<HTMLElement>('[role="alert"]');
  if (!panel) throw new Error('no error panel');
  return panel;
}

describe('malformed files', () => {
  const binary = (): File => new File([new Uint8Array([0, 1, 2, 0, 0, 3, 0, 0])], 'x.csv');

  it('shows an error panel with the parser message and recovers with another file', async () => {
    const { user, repositories } = setup();
    await user.upload(screen.getByLabelText('Entities file (CSV)'), binary());
    const panel = await errorPanel();
    expect(panel.textContent).toContain('NUL bytes');
    expect(screen.queryByRole('group', { name: 'Map entities file columns' })).toBeNull();
    await user.upload(screen.getByLabelText('Entities file (CSV)'), csv(ENTITIES, 'entities.csv'));
    expect(await screen.findByRole('group', { name: 'Map entities file columns' })).toBeTruthy();
    expect(screen.queryByText(/NUL bytes/)).toBeNull();
    const listed = await repositories.worlds.listWorlds();
    expect(listed.ok && listed.value).toEqual([]);
  });

  it('shows an error panel when the parser throws', async () => {
    const { user } = setup({
      parse: () => Promise.reject(new Error('boom /secret/path')),
    });
    await user.upload(screen.getByLabelText('Entities file (CSV)'), csv(ENTITIES));
    const panel = await errorPanel();
    expect(panel.textContent).toContain('unexpected error');
    expect(panel.textContent).not.toContain('secret');
  });

  it('shows the parser failure for an empty table', async () => {
    const { user } = setup();
    await user.upload(screen.getByLabelText('Entities file (CSV)'), csv('\n\n'));
    const panel = await errorPanel();
    expect(panel.textContent).toContain('nothing to import');
  });
});

describe('confirm and cancel', () => {
  it('cancel discards the import and never touches the repository', async () => {
    const { user, repositories } = setup();
    const create = vi.spyOn(repositories.worlds, 'createWorld');
    await ready(user);
    await user.click(screen.getByRole('button', { name: 'Cancel import' }));
    expect(create).not.toHaveBeenCalled();
    const listed = await repositories.worlds.listWorlds();
    expect(listed.ok && listed.value).toEqual([]);
    expect(screen.queryByText(/Selected:/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('World name').value).toBe('');
    expect(screen.queryByText('World created')).toBeNull();
  });

  it('confirm builds the world and stores it through the repository', async () => {
    const { user, repositories, onCommitted } = setup();
    const create = vi.spyOn(repositories.worlds, 'createWorld');
    await ready(user);
    await user.click(confirmButton());
    expect(await screen.findByRole('heading', { name: 'World created' })).toBeTruthy();
    expect(create).toHaveBeenCalledOnce();
    const listed = await repositories.worlds.listWorlds();
    expect(
      listed.ok && listed.value.map((w) => [w.id, w.name, w.entityCount, w.relationshipCount]),
    ).toEqual([['world-1', 'Test world', 3, 2]]);
    const stored = await repositories.worlds.getWorld('world-1');
    expect(stored.ok && stored.value.entities.map((e) => e.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ]);
    expect(stored.ok && stored.value.sourceLabel).toBe('CSV import');
    expect(stored.ok && stored.value.isSynthetic).toBe(false);
    expect(onCommitted).toHaveBeenCalledOnce();
    const status = screen.getByRole('status').textContent;
    expect(status).toContain('3 entities and 2 relationships');
    expect(screen.getByText(/only in this browser session/)).toBeTruthy();
    expect(screen.getByText(/not saved to your account or to this device/)).toBeTruthy();
  });

  it('stores attributes selected in the mapping', async () => {
    const { user, repositories } = setup();
    await ready(user);
    await user.click(group('Map entities file columns').getByRole('checkbox', { name: 'region' }));
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    const stored = await repositories.worlds.getWorld('world-1');
    expect(stored.ok && stored.value.entities[0]?.attributes).toEqual({ region: 'N' });
  });

  it('requires a world name before confirming', async () => {
    const { user } = setup();
    await chooseA(user);
    await suggestAll(user);
    expect(confirmButton().disabled).toBe(true);
    expect(screen.getByText('Enter a name for the world.')).toBeTruthy();
    await nameWorld(user);
    expect(confirmButton().disabled).toBe(false);
  });

  it('shows a repository failure, reports no success and allows a retry', async () => {
    const { user, repositories } = setup();
    const create = vi
      .spyOn(repositories.worlds, 'createWorld')
      .mockResolvedValueOnce(err(unavailable()));
    await ready(user);
    await user.click(confirmButton());
    const alert = await screen.findByText(/The service is currently unavailable\./);
    expect(alert.textContent).toContain('The world was not created');
    expect(screen.queryByRole('heading', { name: 'World created' })).toBeNull();
    expect(confirmButton().disabled).toBe(false);
    const listed = await repositories.worlds.listWorlds();
    expect(listed.ok && listed.value).toEqual([]);
    await user.click(confirmButton());
    expect(await screen.findByRole('heading', { name: 'World created' })).toBeTruthy();
    expect(create).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/The service is currently unavailable/)).toBeNull();
  });

  it('treats a throwing repository as a failure without success', async () => {
    const { user, repositories } = setup();
    vi.spyOn(repositories.worlds, 'createWorld').mockRejectedValueOnce(new Error('db exploded'));
    await ready(user);
    await user.click(confirmButton());
    expect(await screen.findByText(/The world was not created/)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'World created' })).toBeNull();
    expect(document.body.textContent).not.toContain('db exploded');
  });

  it('commits once when confirm is clicked repeatedly while the write is pending', async () => {
    const { user, repositories } = setup();
    let release: () => void = () => undefined;
    const real = repositories.worlds.createWorld.bind(repositories.worlds);
    const create = vi
      .spyOn(repositories.worlds, 'createWorld')
      .mockImplementation(async (world) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return real(world);
      });
    await ready(user);
    const button = confirmButton();
    await user.dblClick(button);
    await user.click(button);
    expect(create).toHaveBeenCalledOnce();
    expect(confirmButton().disabled).toBe(true);
    expect(confirmButton().textContent).toBe('Creating world');
    expect(screen.queryByRole('heading', { name: 'World created' })).toBeNull();
    release();
    expect(await screen.findByRole('heading', { name: 'World created' })).toBeTruthy();
    const listed = await repositories.worlds.listWorlds();
    expect(listed.ok && listed.value).toHaveLength(1);
    expect(create).toHaveBeenCalledOnce();
  });

  it('does not create a world while every flow type is cleared', async () => {
    const { user, repositories } = setup();
    const create = vi.spyOn(repositories.worlds, 'createWorld');
    await ready(user);
    await user.click(flowBox('supplies'));
    await user.click(flowBox('delivers'));
    expect(confirmButton().disabled).toBe(true);
    expect(screen.getAllByText('Select at least one flow type.').length).toBeGreaterThan(0);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('flow types', () => {
  const REL_TYPES =
    'source id,destination id,relationship type\na,b,Supplies\nb,c,supplies \na,c,Delivers\nc,a,Info Share\n';

  it('selects every relationship type in the file by default, with normalized duplicates merged', async () => {
    const { user, onCommitted } = setup();
    await chooseA(user, ENTITIES, REL_TYPES);
    await suggestAll(user);
    expect(flowBoxes()).toEqual(['supplies', 'delivers', 'info_share']);
    for (const t of ['supplies', 'delivers', 'info_share']) expect(flowBox(t).checked).toBe(true);
    await nameWorld(user);
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    const world = onCommitted.mock.calls[0]?.[0] as World;
    expect([...world.flowTypes].sort()).toEqual(['delivers', 'info_share', 'supplies']);
  });

  it('does not offer goods unless the file has it', async () => {
    const { user, onCommitted } = setup();
    await ready(user);
    expect(flowBoxes()).toEqual(['supplies', 'delivers']);
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    expect((onCommitted.mock.calls[0]?.[0] as World).flowTypes).toEqual(['supplies', 'delivers']);
  });

  it('persists a deselection, and reselecting restores the type', async () => {
    const { user, repositories, onCommitted } = setup();
    await ready(user);
    await user.click(flowBox('delivers'));
    expect(flowBox('delivers').checked).toBe(false);
    await user.click(flowBox('delivers'));
    await user.click(flowBox('supplies'));
    await user.click(flowBox('supplies'));
    await user.click(flowBox('delivers'));
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    const world = onCommitted.mock.calls[0]?.[0] as World;
    expect(world.flowTypes).toEqual(['supplies']);
    const stored = await repositories.worlds.getWorld(world.id);
    expect(stored.ok && stored.value.flowTypes).toEqual(['supplies']);
  });

  it('keeps a deselection when the mapping changes and the type is still present', async () => {
    const { user } = setup();
    await ready(user);
    await user.click(flowBox('delivers'));
    const select = group('Map relationships file columns').getByLabelText<HTMLSelectElement>(
      'relationship type (optional)',
    );
    await user.selectOptions(select, '');
    expect(flowBoxes()).toEqual(['unknown']);
    expect(flowBox('unknown').checked).toBe(true);
    await user.selectOptions(select, '2');
    expect(flowBoxes()).toEqual(['supplies', 'delivers']);
    expect(flowBox('delivers').checked).toBe(false);
    expect(flowBox('supplies').checked).toBe(true);
  });

  it('resets choices when a different relationships file is chosen', async () => {
    const { user } = setup();
    await ready(user);
    await user.click(flowBox('delivers'));
    await user.upload(
      screen.getByLabelText('Relationships file (CSV)'),
      csv(RELATIONSHIPS, 'again.csv'),
    );
    await suggestAll(user);
    expect(flowBox('delivers').checked).toBe(true);
  });

  it('uses the edge file types in Mode B', async () => {
    const { user, onCommitted } = setup();
    await user.click(screen.getByRole('radio', { name: /Mode B/ }));
    await user.upload(screen.getByLabelText('Edges file (CSV)'), csv(EDGES, 'edges.csv'));
    const edges = await screen.findByRole('group', { name: 'Map edges file columns' });
    await user.click(within(edges).getByRole('button', { name: 'Use suggested mapping' }));
    expect(flowBoxes()).toEqual(['supplies', 'delivers']);
    await user.click(flowBox('supplies'));
    await nameWorld(user);
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    expect((onCommitted.mock.calls[0]?.[0] as World).flowTypes).toEqual(['delivers']);
  });

  it('imports a file with no relationships, with no flow types and no alert', async () => {
    const { user, onCommitted } = setup();
    await chooseA(user, ENTITIES, 'source id,destination id,relationship type\n');
    await suggestAll(user);
    expect(flowBoxes()).toEqual([]);
    await nameWorld(user);
    expect(screen.queryByText('Select at least one flow type.')).toBeNull();
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    const world = onCommitted.mock.calls[0]?.[0] as World;
    expect(world.relationships).toHaveLength(0);
    expect(world.flowTypes).toEqual([]);
  });

  it('lists no types and blocks nothing extra before the preview is valid', () => {
    setup();
    expect(flowBoxes()).toEqual([]);
    expect(screen.queryByText('Select at least one flow type.')).toBeNull();
  });
});

describe('keep original CSV', () => {
  it('is shown, off by default, cannot be turned on, and does not claim storage', async () => {
    const { user, repositories } = setup();
    const create = vi.spyOn(repositories.worlds, 'createWorld');
    const box = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Keep a copy of the original CSV file(s) in my account',
    });
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    expect(screen.getByText(/not available yet/)).toBeTruthy();
    await chooseA(user);
    await suggestAll(user);
    await nameWorld(user);
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    expect(JSON.stringify(create.mock.calls)).not.toContain('Supplier,Alpha');
    expect(document.body.textContent).not.toMatch(
      /original (file|CSV)s? (was|were|is|are) (saved|stored|kept)/i,
    );
  });
});

describe('keep original CSV with a file store', () => {
  const failed = (name: string, capacity: boolean): RetainResult => ({
    status: 'failed',
    name,
    cleaned: true,
    failure: { error: unavailable(), capacity, tooLarge: false },
  });
  const stored = (name: string): RetainResult => ({ status: 'duplicate', name });

  function withStore(retain: SourceFileStore['retain']) {
    const sourceFiles = { retain } as SourceFileStore;
    const repositories = createInMemoryRepositories();
    let n = 0;
    render(
      <ImportFlow
        repository={repositories.worlds}
        parseFile={parseFile}
        newId={() => `world-${String(++n)}`}
        sourceFiles={sourceFiles}
      />,
    );
    return { user: userEvent.setup() };
  }
  const box = () =>
    screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Keep a copy of the original CSV file(s) in my account',
    });
  async function fill(user: User) {
    await chooseA(user);
    await suggestAll(user);
    await nameWorld(user);
  }

  it('is enabled and still off by default, and keeps nothing unless ticked', async () => {
    const retain = vi.fn<SourceFileStore['retain']>(() => Promise.resolve([]));
    const { user } = withStore(retain);
    expect(box().disabled).toBe(false);
    expect(box().checked).toBe(false);
    await fill(user);
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    expect(retain).not.toHaveBeenCalled();
  });

  it('keeps each original file after the world is created, with its role and name', async () => {
    const retain = vi.fn<SourceFileStore['retain']>((_id, files) =>
      Promise.resolve(files.map((f) => stored(f.name))),
    );
    const { user } = withStore(retain);
    await fill(user);
    await user.click(box());
    expect(box().checked).toBe(true);
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    await screen.findByText(/entities\.csv: the same file is already kept/);
    expect(retain).toHaveBeenCalledTimes(1);
    const [worldId, files] = retain.mock.calls[0] ?? [];
    expect(worldId).toBe('world-1');
    expect((files ?? []).map((f) => [f.role, f.name])).toEqual([
      ['entities', 'entities.csv'],
      ['relationships', 'relationships.csv'],
    ]);
    expect(await files?.[0]?.file.text()).toBe(ENTITIES);
  });

  it('keeps the world when keeping a file fails, says so plainly, and can try again', async () => {
    const retain = vi
      .fn<SourceFileStore['retain']>()
      .mockResolvedValueOnce([failed('entities.csv', true), stored('relationships.csv')])
      .mockResolvedValueOnce([stored('entities.csv')]);
    const { user } = withStore(retain);
    await fill(user);
    await user.click(box());
    await user.click(confirmButton());
    await screen.findByRole('heading', { name: 'World created' });
    await screen.findByText(/entities\.csv: not kept\. The cloud storage for this app is full/);
    expect(screen.getByText(/The world was created\./)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/quota|allowance|your (limit|space)/i);
    await user.click(screen.getByRole('button', { name: 'Try keeping the files again' }));
    await screen.findByText(/entities\.csv: the same file is already kept/);
    // only the file that failed was sent the second time
    expect(retain.mock.calls[1]?.[1].map((f) => f.name)).toEqual(['entities.csv']);
    expect(screen.queryByRole('button', { name: 'Try keeping the files again' })).toBeNull();
  });

  it('stores the files end to end on the fake project: row, object, and dedupe on a second import', async () => {
    const t = createFakeCloudWithFiles({
      sha256: async (b) => {
        const text = await readText(b);
        let h = 0;
        for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
        return h.toString(16).padStart(8, '0').repeat(8);
      },
    });
    let n = 0;
    const ids = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
    render(
      <ImportFlow
        repository={t.repos.worlds}
        parseFile={parseFile}
        newId={() => ids[n++] ?? crypto.randomUUID()}
        sourceFiles={t.files.sourceFiles}
      />,
    );
    const user = userEvent.setup();
    await fill(user);
    await user.click(box());
    await user.click(confirmButton());
    await screen.findByText(/entities\.csv: a copy is kept in your account/);
    expect(t.backend.rows('source_files').map((r) => r.upload_state)).toEqual([
      'uploaded',
      'uploaded',
    ]);
    expect(t.storage.objects()).toHaveLength(2);
    expect(t.storage.objects().every((o) => o.path.startsWith(`${TEST_USER}/`))).toBe(true);
  });

  it('says the world is saved to the account, not to this device, when the repository is the cloud', async () => {
    const repositories = createInMemoryRepositories();
    render(
      <ImportFlow
        repository={repositories.worlds}
        parseFile={parseFile}
        newId={() => 'world-1'}
        savedToAccount
      />,
    );
    const user = userEvent.setup();
    await fill(user);
    await user.click(confirmButton());
    await screen.findByText(/It is saved to your account in the cloud/);
    expect(document.body.textContent).not.toMatch(/local draft|on this device as/i);
  });

  it('shows no per-user or quota wording', () => {
    const retain = vi.fn<SourceFileStore['retain']>(() => Promise.resolve([]));
    withStore(retain);
    expect(document.body.textContent).not.toMatch(/quota|allowance/i);
  });
});

describe('accessibility', () => {
  it('has no axe violations with a preview and issues showing', async () => {
    const { user } = setup();
    await chooseA(user, 'id,type,name\na,T,A\n,T,B\nc,T,C\n', 'source id,destination id\na,c\n');
    await suggestAll(user);
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
