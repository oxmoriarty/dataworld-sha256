import { describe, expect, it, vi } from 'vitest';
import { createFakeBrowser } from '../../testing/fakeTabs';
import { createLeaderElection, leaderLockName } from './leader';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

function join(browser: ReturnType<typeof createFakeBrowser>, userId: string) {
  const tab = browser.tab();
  const changes: boolean[] = [];
  const election = createLeaderElection({
    userId,
    locks: tab.locks,
    onChange: (leader) => changes.push(leader),
  });
  election.start();
  return { tab, election, changes };
}

describe('leader election with Web Locks', () => {
  it('elects exactly one leader among several tabs of one user', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    const b = join(browser, U1);
    const c = join(browser, U1);
    await browser.flush();
    expect([a, b, c].filter((t) => t.election.isLeader())).toHaveLength(1);
    expect(a.election.isLeader()).toBe(true);
    expect(browser.holder(leaderLockName(U1))).toBe(a.tab.id);
    expect(browser.waiting(leaderLockName(U1))).toBe(2);
    expect(a.election.mode).toBe('locks');
  });

  it('hands the lock to the next tab when the leader releases it', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    const b = join(browser, U1);
    await browser.flush();
    a.election.stop();
    await browser.flush();
    expect(a.election.isLeader()).toBe(false);
    expect(a.changes).toEqual([true, false]);
    expect(b.election.isLeader()).toBe(true);
    expect(b.changes).toEqual([true]);
  });

  it('hands the lock to the next tab when the leader tab dies', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    const b = join(browser, U1);
    const c = join(browser, U1);
    await browser.flush();
    a.tab.kill();
    await browser.flush();
    expect(b.election.isLeader()).toBe(true);
    expect(c.election.isLeader()).toBe(false);
    b.tab.kill();
    await browser.flush();
    expect(c.election.isLeader()).toBe(true);
  });

  it('a tab that leaves the queue before it was served never becomes leader', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    const b = join(browser, U1);
    await browser.flush();
    b.election.stop();
    a.election.stop();
    await browser.flush();
    expect(b.changes).toEqual([]);
    expect(browser.holder(leaderLockName(U1))).toBeNull();
  });

  it('keeps one leader per user: another user is unaffected', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    const other = join(browser, U2);
    await browser.flush();
    expect(a.election.isLeader()).toBe(true);
    expect(other.election.isLeader()).toBe(true);
    a.tab.kill();
    await browser.flush();
    expect(other.election.isLeader()).toBe(true);
    expect(other.changes).toEqual([true]);
  });

  it('start is idempotent', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    a.election.start();
    await browser.flush();
    expect(a.changes).toEqual([true]);
  });
});

describe('fallback without Web Locks', () => {
  it('every tab is its own leader, at once, and says so', () => {
    const onChange = vi.fn();
    const election = createLeaderElection({ userId: U1, locks: null, onChange });
    election.start();
    expect(election.mode).toBe('unsupported');
    expect(election.isLeader()).toBe(true);
    expect(onChange).toHaveBeenCalledWith(true);
    election.stop();
    expect(election.isLeader()).toBe(false);
  });

  it('acts alone when the browser refuses the lock request', async () => {
    const onChange = vi.fn();
    const election = createLeaderElection({
      userId: U1,
      locks: { request: () => Promise.reject(new Error('SecurityError')) },
      onChange,
    });
    election.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(election.mode).toBe('unsupported');
    expect(election.isLeader()).toBe(true);
  });

  it('acts alone when the request throws', () => {
    const election = createLeaderElection({
      userId: U1,
      locks: {
        request: () => {
          throw new Error('nope');
        },
      },
      onChange: () => undefined,
    });
    election.start();
    expect(election.mode).toBe('unsupported');
    expect(election.isLeader()).toBe(true);
  });

  it('uses the lock name of the user, never of another', () => {
    expect(leaderLockName(U1)).not.toBe(leaderLockName(U2));
    expect(leaderLockName(U1)).toContain(U1);
  });
});

describe('stopping while the lock is being granted', () => {
  it('gives the lock back instead of holding it for a stopped tab', async () => {
    const browser = createFakeBrowser();
    const a = join(browser, U1);
    const b = join(browser, U1);
    await browser.flush();
    // `a` releases, which grants the lock to `b`; `b` stops before its callback ran.
    a.election.stop();
    b.election.stop();
    await browser.flush();
    expect(browser.holder(leaderLockName(U1))).toBeNull();
    expect(b.election.isLeader()).toBe(false);
    expect(b.changes).not.toContain(true);
  });
});
