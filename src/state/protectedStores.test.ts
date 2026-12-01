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
