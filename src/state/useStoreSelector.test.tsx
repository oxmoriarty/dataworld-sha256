// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createStore } from './store';
import { useStoreSelector } from './useStoreSelector';

afterEach(cleanup);

interface S {
  readonly a: number;
  readonly b: number;
}

describe('useStoreSelector', () => {
  it('rerenders only for the selected slice', () => {
    const store = createStore<S>({ a: 1, b: 1 });
    let renders = 0;
    const selectA = (s: S) => s.a;
    function Comp() {
      renders++;
      return <p>{useStoreSelector(store, selectA)}</p>;
    }
    render(<Comp />);
    expect(renders).toBe(1);
    act(() => {
      store.setState((s) => ({ ...s, b: 2 }));
    });
    expect(renders).toBe(1);
    act(() => {
      store.setState((s) => ({ ...s, a: 5 }));
    });
    expect(renders).toBe(2);
    expect(screen.getByText('5')).toBeTruthy();
  });

  it('does not rerender for equal selections of new objects', () => {
    const store = createStore<S>({ a: 1, b: 1 });
    let renders = 0;
    const select = (s: S) => ({ a: s.a });
    const same = (x: { a: number }, y: { a: number }) => x.a === y.a;
    function Comp() {
      renders++;
      return <p>{useStoreSelector(store, select, same).a}</p>;
    }
    render(<Comp />);
    act(() => {
      store.setState((s) => ({ ...s, b: 9 }));
    });
    expect(renders).toBe(1);
  });
});
