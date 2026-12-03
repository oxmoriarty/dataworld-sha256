// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCsvText } from '../../../adapters/csv/parseCsv';
import { createInMemoryRepositories } from '../../../adapters/memory/memoryRepositories';
import { ImportFlow, type ParseFile } from './ImportFlow';
import {
  isStorable,
  readImportDraft,
  slotBytes,
  type ImportDraftData,
  type ImportDraftStore,
} from './importDraft';

afterEach(cleanup);

const ENTITIES = 'id,type,name\na,Supplier,Alpha\nb,Factory,Beta\n';
const RELATIONSHIPS = 'source id,destination id,relationship type\na,b,supplies\n';

const parseFile: ParseFile = async (file, options) => parseCsvText(await file.text(), options);

/** A store that keeps what was saved, the way the user's database does across a reload. */
function memoryDraftStore(initial: unknown = null, persistent = true) {
  let saved: unknown = initial;
  const store: ImportDraftStore = {
    load: vi.fn(() => Promise.resolve(saved)),
    save: vi.fn((draft: ImportDraftData) => {
      saved = JSON.parse(JSON.stringify(draft)) as unknown;
      return Promise.resolve(true);
    }),
    clear: vi.fn(() => {
      saved = null;
      return Promise.resolve();
    }),
    isPersistent: () => Promise.resolve(persistent),
  };
  return { store, saved: () => saved };
}

function mount(store: ImportDraftStore) {
  const repository = createInMemoryRepositories().worlds;
  return render(
    <ImportFlow
      repository={repository}
      parseFile={parseFile}
      draftStore={store}
      newId={() => 'w'}
    />,
  );
}

async function fillMapping(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(
    screen.getByLabelText('Entities file (CSV)'),
    new File([ENTITIES], 'entities.csv', { type: 'text/csv' }),
  );
  await screen.findByRole('group', { name: 'Map entities file columns' });
  await user.upload(
    screen.getByLabelText('Relationships file (CSV)'),
    new File([RELATIONSHIPS], 'relationships.csv', { type: 'text/csv' }),
  );
  await screen.findByRole('group', { name: 'Map relationships file columns' });
  for (const b of screen.getAllByRole('button', { name: 'Use suggested mapping' })) {
    await user.click(b);
  }
  await user.type(screen.getByLabelText('World name'), 'Draft world');
}

describe('import in progress', () => {
  it('is saved while mapping and restored after a reload, with the preview and mapping intact', async () => {
    const user = userEvent.setup();
    const kept = memoryDraftStore();
    const first = mount(kept.store);
    await fillMapping(user);
    await waitFor(() => {
      expect(readImportDraft(kept.saved())?.name).toBe('Draft world');
    });
    const draft = readImportDraft(kept.saved());
    expect(draft?.slots.entities?.table.rows).toHaveLength(2);
    expect(draft?.mappings.entities.id).toBe(0);
    first.unmount();

    mount(memoryDraftStore(kept.saved()).store);
    expect(await screen.findByText(/restored from this device/)).toBeTruthy();
    expect(screen.getByText('Selected: entities.csv')).toBeTruthy();
    expect(screen.getByText('Selected: relationships.csv')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('World name').value).toBe('Draft world');
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm import' });
    await waitFor(() => {
      expect(confirm.disabled).toBe(false);
    });
    // Only the parsed table was kept, so the read options cannot be changed without the file.
    const entities = within(screen.getByRole('region', { name: 'Entities file' }));
    expect(entities.getByLabelText<HTMLInputElement>('First row is a header').disabled).toBe(true);
  });

  it('is cleared when the import is cancelled and when it is confirmed', async () => {
    const user = userEvent.setup();
    const kept = memoryDraftStore();
    mount(kept.store);
    await fillMapping(user);
    await waitFor(() => {
      expect(kept.saved()).not.toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Cancel import' }));
    await waitFor(() => {
      expect(kept.saved()).toBeNull();
    });

    await fillMapping(user);
    await waitFor(() => {
      expect(kept.saved()).not.toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Confirm import' }));
    await screen.findByRole('heading', { name: 'World created' });
    expect(kept.saved()).toBeNull();
    expect(screen.getByText(/saved on this device as a local draft/)).toBeTruthy();
    expect(screen.getByText(/not saved to the cloud/)).toBeTruthy();
  });

  it('says the world is not saved when nothing can be stored', async () => {
    const user = userEvent.setup();
    mount(memoryDraftStore(null, false).store);
    await fillMapping(user);
    await user.click(screen.getByRole('button', { name: 'Confirm import' }));
    await screen.findByRole('heading', { name: 'World created' });
    expect(screen.getByText(/only in this browser session/)).toBeTruthy();
  });

  it('ignores and removes a saved draft it cannot read', async () => {
    const kept = memoryDraftStore({ version: 99, junk: true });
    mount(kept.store);
    await waitFor(() => {
      expect(kept.store.clear).toHaveBeenCalled();
    });
    expect(screen.queryByText(/restored from this device/)).toBeNull();
  });

  it('tells the user the stored copy is on this device and removed by Clear local data', async () => {
    const user = userEvent.setup();
    const kept = memoryDraftStore();
    const first = mount(kept.store);
    await fillMapping(user);
    await waitFor(() => {
      expect(kept.saved()).not.toBeNull();
    });
    first.unmount();
    mount(memoryDraftStore(kept.saved()).store);
    const banner = await screen.findByText(/restored from this device/);
    expect(banner.textContent).toMatch(/unencrypted on this device/);
    expect(banner.textContent).toMatch(/Clear local data/);
  });
});

describe('oversize import', () => {
  // 5.5 million two-byte characters: under 10 MB as characters, over 10 MB as UTF-8 bytes.
  const bigCell = 'é'.repeat(5_500_000);
  const bigParse: ParseFile = async (file, options) => {
    const result = await parseFile(file, options);
    if (result.ok && (file as File).name === 'big.csv') {
      return {
        ...result,
        table: { ...result.table, rows: [{ row: 2, cells: [bigCell] }] },
      };
    }
    return result;
  };

  it('removes the older saved draft and tells the user it will not survive a reload', async () => {
    const user = userEvent.setup();
    const kept = memoryDraftStore();
    render(
      <ImportFlow
        repository={createInMemoryRepositories().worlds}
        parseFile={bigParse}
        draftStore={kept.store}
        newId={() => 'w'}
      />,
    );
    await fillMapping(user);
    await waitFor(() => {
      expect(kept.saved()).not.toBeNull();
    });
    await user.upload(
      screen.getByLabelText('Entities file (CSV)'),
      new File(['id\nx'], 'big.csv', { type: 'text/csv' }),
    );
    expect(await screen.findByText(/too large to keep on this device/)).toBeTruthy();
    await waitFor(() => {
      expect(kept.saved()).toBeNull();
    });
  });

  it('measures bytes per file, not characters and not the sum of files', () => {
    const slot = (cell: string) => ({
      fileName: 'f.csv',
      header: true,
      delimiter: ',' as const,
      notes: [],
      table: { headers: [], rows: [{ row: 1, cells: [cell] }] },
    });
    expect(slotBytes(slot('é'.repeat(10)))).toBe(20);
    expect(slotBytes(slot('😀'))).toBe(4);
    const base = { version: 1 } as unknown as ImportDraftData;
    const over = { ...base, slots: { entities: slot(bigCell) } } as ImportDraftData;
    expect(isStorable(over)).toBe(false);
    const half = 'a'.repeat(6_000_000);
    const two = {
      ...base,
      slots: { entities: slot(half), relationships: slot(half) },
    } as ImportDraftData;
    expect(isStorable(two)).toBe(true);
  });
});

describe('readImportDraft', () => {
  const valid = {
    version: 1,
    mode: 'B',
    slots: {
      edges: {
        fileName: 'e.csv',
        header: true,
        delimiter: ',',
        notes: [],
        table: { headers: ['s', 'd'], rows: [{ row: 2, cells: ['a', 'b'] }] },
      },
    },
    mappings: {
      entities: { id: null, type: null, name: null, description: null, attributes: [] },
      relationships: { source: null, destination: null, type: null, id: null, attributes: [] },
      edges: {
        source: 0,
        destination: 1,
        sourceType: null,
        destinationType: null,
        sourceName: null,
        destinationName: null,
        type: null,
        id: null,
        attributes: [],
      },
    },
    skipInvalid: false,
    name: 'n',
    description: '',
    deselectedTypes: [],
  };

  it('accepts a well-formed draft', () => {
    expect(readImportDraft(valid)?.slots.edges?.table.rows).toHaveLength(1);
  });

  it.each([
    ['not an object', 'x'],
    ['another version', { ...valid, version: 2 }],
    ['an unknown mode', { ...valid, mode: 'C' }],
    ['a bad delimiter', { ...valid, slots: { edges: { ...valid.slots.edges, delimiter: 'x' } } }],
    [
      'a row without cells',
      {
        ...valid,
        slots: {
          edges: { ...valid.slots.edges, table: { headers: [], rows: [{ row: 1 }] } },
        },
      },
    ],
    [
      'a mapping that is not a column index',
      {
        ...valid,
        mappings: { ...valid.mappings, edges: { ...valid.mappings.edges, source: 'a' } },
      },
    ],
  ])('rejects %s', (_label, value) => {
    expect(readImportDraft(value)).toBeNull();
  });
});
