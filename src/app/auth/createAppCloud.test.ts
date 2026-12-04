import { afterEach, describe, expect, it } from 'vitest';
import { resetSupabaseClientForTests } from '../../adapters/cloud/supabaseClient';
import { loadAppCloud } from './createAppCloud';

afterEach(resetSupabaseClientForTests);

const CONFIG = {
  VITE_SUPABASE_URL: 'https://example-project.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_testkey123',
};

describe('loadAppCloud', () => {
  it('builds a backend from a valid Supabase configuration, without touching the network', async () => {
    const startup = await loadAppCloud(CONFIG);
    expect(startup.kind).toBe('ready');
    if (startup.kind !== 'ready') return;
    const session = startup.cloud.forUser('11111111-1111-4111-8111-111111111111');
    expect(Object.keys(session.services).sort()).toEqual([
      'backups',
      'listAllWorldIds',
      'notices',
      'provenance',
      'sourceFiles',
      'storedFiles',
      'userFiles',
      'worlds',
    ]);
  });

  it('reports "not configured" when the Supabase variables are missing or invalid', async () => {
    expect(await loadAppCloud({})).toEqual({ kind: 'unavailable', reason: 'not_configured' });
    expect(
      await loadAppCloud({ VITE_SUPABASE_URL: 'not a url', VITE_SUPABASE_PUBLISHABLE_KEY: 'x' }),
    ).toEqual({
      kind: 'unavailable',
      reason: 'not_configured',
    });
  });

  it('reports "load failed" when the cloud code chunk cannot be loaded', async () => {
    const startup = await loadAppCloud(CONFIG, () =>
      Promise.reject(new Error('Failed to fetch dynamically imported module')),
    );
    expect(startup).toEqual({ kind: 'unavailable', reason: 'load_failed' });
  });

  it('reports "load failed" when building the backend throws', async () => {
    const startup = await loadAppCloud(CONFIG, () =>
      Promise.resolve({
        buildAppCloud: () => {
          throw new Error('boom');
        },
      }),
    );
    expect(startup).toEqual({ kind: 'unavailable', reason: 'load_failed' });
  });
});
