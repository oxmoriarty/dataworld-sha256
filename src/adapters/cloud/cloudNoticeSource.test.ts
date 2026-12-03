import { describe, expect, it } from 'vitest';
import { error, value } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER } from '../../testing/fakeCloud';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import { createNoticeSource } from './cloudNoticeSource';

// app_notices against the in-repo fake (migrations 0003 and 0004). Whether the project's policy and
// the dashboard edit path behave the same is in docs/pending-live-checks.md.
const T0 = Date.UTC(2026, 0, 1);

function setup() {
  let t = T0;
  const backend = createFakeSupabase({ now: () => (t += 1000) });
  const source = (user: string | null = TEST_USER) =>
    createNoticeSource({ client: backend.client(user) });
  return { backend, source };
}

describe('app_notices', () => {
  it('lists the active notices, newest first, and nothing else', async () => {
    const { backend, source } = setup();
    backend.seed('app_notices', { message: 'older', severity: 'info' });
    backend.seed('app_notices', { message: 'retired', active: false });
    backend.seed('app_notices', {
      message: 'Storage is nearly full. Please remove unneeded data.',
      severity: 'warning',
    });
    const notices = value(await source().list());
    expect(notices.map((n) => [n.message, n.severity])).toEqual([
      ['Storage is nearly full. Please remove unneeded data.', 'warning'],
      ['older', 'info'],
    ]);
    expect(notices[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(notices[0]?.createdAt).toBeGreaterThan(T0);
  });

  it('is the same for every signed-in user and needs a session', async () => {
    const { backend, source } = setup();
    backend.seed('app_notices', { message: 'hello' });
    expect(value(await source(OTHER_USER).list())).toHaveLength(1);
    expect(error(await source(null).list()).kind).toBe('permission_denied');
  });

  it('returns nothing when no notice is active', async () => {
    const { source } = setup();
    expect(value(await source().list())).toEqual([]);
  });

  it('has no way to write a notice', async () => {
    const { backend, source } = setup();
    expect(Object.keys(source())).toEqual(['list']);
    const write = await backend.client(TEST_USER).from('app_notices').insert({ message: 'x' });
    expect(write.error?.code).toBe('42501');
    expect(backend.rows('app_notices')).toHaveLength(0);
  });

  it('reports an unreachable project, not an empty list', async () => {
    const { backend, source } = setup();
    backend.failNext({
      table: 'app_notices',
      operation: 'select',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    expect(error(await source().list()).kind).toBe('unavailable');
  });

  it('refuses a row that fails validation instead of showing part of it', async () => {
    const { backend, source } = setup();
    backend.seed('app_notices', { message: 'fine' });
    backend.tamper(
      'app_notices',
      () => true,
      () => ({ severity: 'critical' }),
    );
    expect(error(await source().list()).kind).toBe('integrity');
    backend.tamper(
      'app_notices',
      () => true,
      () => ({ severity: 'info', message: '' }),
    );
    expect(error(await source().list()).kind).toBe('integrity');
  });
});
