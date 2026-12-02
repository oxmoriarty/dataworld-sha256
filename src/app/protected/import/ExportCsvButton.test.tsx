// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAttributes } from '../../../core/model';
import type { World } from '../../../core/model/types';
import { ExportCsvButton } from './ExportCsvButton';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const world: World = {
  id: 'w',
  name: 'My world / 1',
  sourceLabel: 'CSV',
  isSynthetic: false,
  schemaVersion: 1,
  flowTypes: ['goods'],
  entities: [
    { key: 'a', type: 't', typeLabel: 't', name: '=evil', attributes: createAttributes([]) },
  ],
  relationships: [],
  createdAt: 1,
  revision: 1,
};

describe('ExportCsvButton', () => {
  it('labels the export as CSV, not a backup, and passes both files to the download seam', async () => {
    const download = vi.fn();
    render(<ExportCsvButton world={world} download={download} />);
    expect(screen.getByText(/not a backup/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(download).toHaveBeenCalledTimes(2);
    expect(download.mock.calls[0]?.[0]).toBe('My-world-1-entities.csv');
    expect(download.mock.calls[0]?.[1]).toContain("a,t,'=evil");
    expect(download.mock.calls[1]?.[0]).toBe('My-world-1-relationships.csv');
  });

  it('downloads through object URLs and revokes them', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    render(<ExportCsvButton world={world} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(create).toHaveBeenCalledTimes(2);
    expect(click).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });
});
