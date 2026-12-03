import { afterEach, describe, expect, it } from 'vitest';
import { resetSupabaseClientForTests } from '../../adapters/cloud/supabaseClient';
import { CLOUD_WORLDS_VAR, cloudWorldsEnabled, loadAppCloud } from './createAppCloud';

afterEach(resetSupabaseClientForTests);

const CONFIG = {
  VITE_SUPABASE_URL: 'https://example-project.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_testkey123',
};

describe('the cloud worlds switch', () => {
  it('is off by default and for any value other than exactly "on"', () => {
    expect(cloudWorldsEnabled({})).toBe(false);
    for (const v of ['', 'true', '1', 'ON', 'yes', 'off', true, undefined]) {
      expect(cloudWorldsEnabled({ [CLOUD_WORLDS_VAR]: v })).toBe(false);
    }
    expect(cloudWorldsEnabled({ [CLOUD_WORLDS_VAR]: 'on' })).toBe(true);
  });

  it('gives no backend when the switch is off, even with a valid Supabase configuration', async () => {
    expect(await loadAppCloud(CONFIG)).toBeNull();
    expect(await loadAppCloud({ ...CONFIG, [CLOUD_WORLDS_VAR]: 'off' })).toBeNull();
  });

  it('gives no backend when the switch is on but Supabase is not configured', async () => {
    expect(await loadAppCloud({ [CLOUD_WORLDS_VAR]: 'on' })).toBeNull();
  });

  it('builds a backend when the switch is on and Supabase is configured, without touching the network', async () => {
    const backend = await loadAppCloud({ ...CONFIG, [CLOUD_WORLDS_VAR]: 'on' });
    expect(backend).not.toBeNull();
    const session = backend?.forUser('11111111-1111-4111-8111-111111111111');
    expect(Object.keys(session?.services ?? {}).sort()).toEqual([
      'notices',
      'sourceFiles',
      'storedFiles',
      'worlds',
    ]);
  });
});
