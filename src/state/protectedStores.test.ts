import { describe, expect, it, vi } from 'vitest';
import { createProtectedStores, createProtectedStoresManager } from './protectedStores';
import { createSessionStore, sessionActions } from './session';

function setup() {
  const session = createSessionStore();
  const factory = vi.fn(createProtectedStores);
  const manager = createProtectedStoresManager(session, factory);
  return { session, factory, manager };
}

describe('protected stores manager', () => {
  it('has no bundle and does not call the factory before a user exists', () => {
    const { manager, factory } = setup();
    expect(manager.getSnapshot()).toBeNull();
    manager.start();
    expect(manager.getSnapshot()).toBeNull();
    expect(factory).not.toHaveBeenCalled();
  });

  it('does nothing before start', () => {
    const { manager, factory, session } = setup();
    session.setState(sessionActions.authenticated('u1'));
    expect(manager.getSnapshot()).toBeNull();
    expect(factory).not.toHaveBeenCalled();
  });

  it('creates on authenticated and keeps across offline', () => {
    const { manager, factory, session } = setup();
    manager.start();
    session.setState(sessionActions.authenticated('u1'));
    const bundle = manager.getSnapshot();
    expect(bundle?.userId).toBe('u1');
    session.setState(sessionActions.authenticatedOffline('u1'));
    expect(manager.getSnapshot()).toBe(bundle);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('synchronises immediately when a user already exists', () => {
    const session = createSessionStore(sessionActions.authenticated('u1'));
    const manager = createProtectedStoresManager(session);
    manager.start();
    expect(manager.getSnapshot()?.userId).toBe('u1');
  });

  it.each([
    ['expired', sessionActions.expired('u1')],
    ['unauthenticated', sessionActions.unauthenticated()],
    ['recovery', sessionActions.recovery()],
    ['initializing', sessionActions.initializing()],
  ])('destroys on %s', (_name, next) => {
    const { manager, session } = setup();
    manager.start();
    session.setState(sessionActions.authenticated('u1'));
    const bundle = manager.getSnapshot();
    session.setState(next);
    expect(manager.getSnapshot()).toBeNull();
    expect(bundle?.world.isDestroyed()).toBe(true);
    bundle?.view.setState({ selectedEntityKey: 'x', searchQuery: '' });
    expect(bundle?.view.getState().selectedEntityKey).toBeNull();
  });

  it('replaces the bundle on user switch and destroys the old one', () => {
    const { manager, session } = setup();
    manager.start();
    session.setState(sessionActions.authenticated('u1'));
    const old = manager.getSnapshot();
    session.setState(sessionActions.authenticated('u2'));
    const next = manager.getSnapshot();
    expect(next?.userId).toBe('u2');
    expect(next).not.toBe(old);
    expect(old?.sync.isDestroyed()).toBe(true);
    expect(next?.sync.isDestroyed()).toBe(false);
  });

  it('notifies subscribers on change', () => {
    const { manager, session } = setup();
    const fn = vi.fn();
    manager.subscribe(fn);
    manager.start();
    session.setState(sessionActions.authenticated('u1'));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('stop destroys and start restarts', () => {
    const { manager, session } = setup();
    manager.start();
    session.setState(sessionActions.authenticated('u1'));
    const bundle = manager.getSnapshot();
    manager.stop();
    expect(manager.getSnapshot()).toBeNull();
    expect(bundle?.wallet.isDestroyed()).toBe(true);
    session.setState(sessionActions.authenticated('u2'));
    expect(manager.getSnapshot()).toBeNull();
    manager.start();
    expect(manager.getSnapshot()?.userId).toBe('u2');
  });
});

describe('wallet state does not outlive a session or a user', () => {
  function connected() {
    const { manager, session } = setup();
    manager.start();
    session.setState(sessionActions.authenticated('A'));
    const bundle = manager.getSnapshot();
    if (!bundle) throw new Error('expected a bundle');
    bundle.wallet.setState({
      status: 'connected',
      wallet: { id: 'w', name: 'Wallet', icon: null, rdns: null, source: 'eip6963' },
      address: '0xabc',
      chainId: 84532,
    });
    return { manager, session, wallet: bundle.wallet };
  }

  it.each([
    ['logout', sessionActions.unauthenticated()],
    ['expiry', sessionActions.expired('A')],
    ['recovery', sessionActions.recovery()],
    ['a different user', sessionActions.authenticated('B')],
  ])('is reset on %s', (_name, next) => {
    const { session, wallet } = connected();
    session.setState(next);
    expect(wallet.getState()).toEqual({ status: 'disconnected' });
  });

  it('the new user starts with a disconnected wallet', () => {
    const { session, manager } = connected();
    session.setState(sessionActions.authenticated('B'));
    expect(manager.getSnapshot()?.wallet.getState()).toEqual({ status: 'disconnected' });
  });

  it('reset replaces the bundle of the same user with empty stores', () => {
    const { manager, wallet } = connected();
    const before = manager.getSnapshot();
    const listener = vi.fn();
    manager.subscribe(listener);
    manager.reset();
    const after = manager.getSnapshot();
    expect(after).not.toBe(before);
    expect(after?.userId).toBe('A');
    expect(wallet.getState()).toEqual({ status: 'disconnected' });
    expect(before?.world.isDestroyed()).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('reset does nothing without a user', () => {
    const { manager } = setup();
    manager.start();
    manager.reset();
    expect(manager.getSnapshot()).toBeNull();
  });
});
