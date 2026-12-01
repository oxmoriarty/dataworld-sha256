// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionStore, sessionActions } from './session';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  useProtectedStores,
} from './StoreProviders';

afterEach(cleanup);

function Who() {
  return <p>user:{useProtectedStores().userId}</p>;
}

function tree() {
  const session = createSessionStore();
  render(
    <StrictMode>
      <SessionStoreProvider store={session}>
        <ProtectedStoresProvider>
          <ProtectedStoresGate fallback={<p>waiting</p>}>
            <Who />
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>
    </StrictMode>,
  );
  return session;
}

describe('store providers', () => {
  it('shows the fallback until a user exists', () => {
    tree();
    expect(screen.getByText('waiting')).toBeTruthy();
  });

  it('shows children after authentication and hides on expiry', () => {
    const session = tree();
    act(() => {
      session.setState(sessionActions.authenticated('u1'));
    });
    expect(screen.getByText('user:u1')).toBeTruthy();
    act(() => {
      session.setState(sessionActions.expired('u1'));
    });
    expect(screen.getByText('waiting')).toBeTruthy();
    expect(screen.queryByText('user:u1')).toBeNull();
  });

  it('works when the user exists at mount under StrictMode', () => {
    const session = createSessionStore(sessionActions.authenticated('u9'));
    render(
      <StrictMode>
        <SessionStoreProvider store={session}>
          <ProtectedStoresProvider>
            <ProtectedStoresGate>
              <Who />
            </ProtectedStoresGate>
          </ProtectedStoresProvider>
        </SessionStoreProvider>
      </StrictMode>,
    );
    expect(screen.getByText('user:u9')).toBeTruthy();
  });

  it('throws when useProtectedStores is used outside a gate', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Who />)).toThrow(/ProtectedStoresGate/);
    spy.mockRestore();
  });
});
