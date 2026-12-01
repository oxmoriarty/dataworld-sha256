import { describe, expect, it, vi } from 'vitest';
import { createStore } from './store';

describe('createStore', () => {
  it('notifies synchronously on change', () => {
    const store = createStore(1);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setState(2);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(store.getState()).toBe(2);
    store.setState((n) => n + 1);
    expect(store.getState()).toBe(3);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does not notify for Object.is-equal state', () => {
    const store = createStore({ a: 1 });
    const fn = vi.fn();
    store.subscribe(fn);
    store.setState((s) => s);
    expect(fn).not.toHaveBeenCalled();
  });

  it('unsubscribes, and twice is safe', () => {
    const store = createStore(0);
    const fn = vi.fn();
    const off = store.subscribe(fn);
    off();
    off();
    store.setState(1);
    expect(fn).not.toHaveBeenCalled();
  });

  it('does not invoke a listener added during notification', () => {
    const store = createStore(0);
    const late = vi.fn();
    store.subscribe(() => {
      store.subscribe(late);
    });
    store.setState(1);
    expect(late).not.toHaveBeenCalled();
    store.setState(2);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('destroy drops listeners and later writes', () => {
    const store = createStore(0);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setState(1);
    store.destroy();
    store.setState(2);
    expect(store.isDestroyed()).toBe(true);
    expect(store.getState()).toBe(1);
    expect(fn).toHaveBeenCalledTimes(1);
    const off = store.subscribe(fn);
    off();
    store.setState(3);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs every listener even if one throws, then rethrows the first error', () => {
    const store = createStore(0);
    const after = vi.fn();
    store.subscribe(() => {
      throw new Error('boom');
    });
    store.subscribe(after);
    expect(() => {
      store.setState(1);
    }).toThrow('boom');
    expect(after).toHaveBeenCalledTimes(1);
    expect(store.getState()).toBe(1);
  });
});
