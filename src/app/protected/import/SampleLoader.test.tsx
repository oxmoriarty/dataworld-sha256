// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCsvText } from '../../../adapters/csv/parseCsv';
import { createInMemoryRepositories } from '../../../adapters/memory/memoryRepositories';
import type { SampleFetch, SampleParse } from '../../../services/importer/loadSample';
import { SampleLoader } from './SampleLoader';

afterEach(cleanup);

const read = (name: string): string =>
  readFileSync(path.resolve(process.cwd(), 'src/data/sample', `${name}.csv`), 'utf8');

const okFetch: SampleFetch = (url) => {
  const body = url.endsWith('entities.csv') ? read('entities') : read('relationships');
  return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(body) });
};
const parseFile: SampleParse = async (file, options) =>
  parseCsvText(await file.text(), { ...options });

function setup(fetchFile: SampleFetch = okFetch) {
  const { worlds } = createInMemoryRepositories();
  const fetchSpy = vi.fn(fetchFile);
  render(
    <SampleLoader
      repository={worlds}
      parseFile={parseFile}
      fetchFile={fetchSpy}
      newId={() => 'sample-1'}
    />,
  );
  return { worlds, fetchSpy, user: userEvent.setup() };
}

const count = async (worlds: ReturnType<typeof createInMemoryRepositories>['worlds']) => {
  const listed = await worlds.listWorlds();
  return listed.ok ? listed.value.length : -1;
};

describe('SampleLoader', () => {
  it('labels the button as synthetic data and fetches nothing before a click', () => {
    const { fetchSpy } = setup();
    expect(screen.getByRole('button', { name: /Load sample \(synthetic data\)/ })).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('creates one synthetic world with one click and offers Open Explorer', async () => {
    const { worlds, user } = setup();
    await user.click(screen.getByRole('button', { name: /Load sample/ }));
    expect(await screen.findByRole('link', { name: 'Open Explorer' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('45 entities and 75 relationships');
    const listed = await worlds.listWorlds();
    expect(listed.ok && listed.value).toHaveLength(1);
    const world = await worlds.getWorld('sample-1');
    expect(world.ok && world.value.isSynthetic).toBe(true);
  });

  it('creates exactly one world on rapid repeated clicks', async () => {
    const { worlds, fetchSpy } = setup();
    const button = screen.getByRole('button', { name: /Load sample/ });
    button.click();
    button.click();
    button.click();
    await screen.findByRole('link', { name: 'Open Explorer' });
    expect(await count(worlds)).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('shows an error, creates nothing, and succeeds on retry', async () => {
    let down = true;
    const { worlds, user } = setup((url) =>
      down
        ? Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') })
        : okFetch(url),
    );
    await user.click(screen.getByRole('button', { name: /Load sample/ }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    });
    expect(await count(worlds)).toBe(0);
    down = false;
    await user.click(screen.getByRole('button', { name: 'Retry loading sample' }));
    await screen.findByRole('link', { name: 'Open Explorer' });
    expect(await count(worlds)).toBe(1);
  });
});
