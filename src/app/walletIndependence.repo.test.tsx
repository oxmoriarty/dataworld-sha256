// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
} from '../state';
import { FakeAuthService } from '../testing/auth';
import { AuthServiceProvider } from './auth/AuthServiceContext';
import { LogoutProvider } from './auth/SessionActionsContext';
import { ok } from '../core/result';
import AccountView from './protected/Account';
import BackupView from './protected/Backup';
import DashboardView from './protected/Dashboard';
import ImportView from './protected/Import';
import ProvenanceView from './protected/Provenance';
import ReportsView from './protected/Reports';
import ScenarioLabView from './protected/ScenarioLab';
import VerifyView from './protected/Verify';
import { Header } from './shell/Header';

/**
 * Wallet independence (R-9.5 AC1 to AC3 and AC7, R-9.1 AC1 and AC7; design 10.3). Nothing in the
 * application may look for a wallet before the user opens the wallet picker, and no view needs
 * one. These tests run every protected view with no provider on the page and count any look at
 * `window.ethereum` and any `eip6963:requestProvider` event. The browser-level flows (register,
 * login, import, simulation, report, event creation, backup and restore, bundle verification) are
 * in `e2e/wallet-independence.spec.ts`.
 */

let ethereumReads = 0;
let providerRequests = 0;
const countRequest = (): void => {
  providerRequests += 1;
};

beforeEach(() => {
  ethereumReads = 0;
  providerRequests = 0;
  Object.defineProperty(window, 'ethereum', {
    configurable: true,
    get: () => {
      ethereumReads += 1;
      return undefined;
    },
  });
  window.addEventListener('eip6963:requestProvider', countRequest);
});
afterEach(() => {
  cleanup();
  window.removeEventListener('eip6963:requestProvider', countRequest);
  Reflect.deleteProperty(window, 'ethereum');
});

function inApp(path: string, ui: ReactElement) {
  window.history.replaceState(null, '', path);
  const auth = new FakeAuthService();
  auth.setStoredSession('user-1');
  return render(
    <AuthServiceProvider auth={auth}>
      <LogoutProvider logout={() => Promise.resolve(ok(undefined))}>
        <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('user-1'))}>
          <ProtectedStoresProvider>
            <ProtectedStoresGate>
              <main>{ui}</main>
            </ProtectedStoresGate>
          </ProtectedStoresProvider>
        </SessionStoreProvider>
      </LogoutProvider>
    </AuthServiceProvider>,
  );
}

const VIEWS: readonly [string, string, () => ReactElement][] = [
  ['Dashboard', '/app', () => <DashboardView />],
  ['Import', '/app/import', () => <ImportView />],
  ['Scenario Lab', '/app/scenarios', () => <ScenarioLabView />],
  ['Reports', '/app/reports', () => <ReportsView />],
  ['Provenance', '/app/provenance', () => <ProvenanceView />],
  ['Verify', '/app/verify', () => <VerifyView />],
  ['Backup & Data', '/app/backup', () => <BackupView />],
  ['Account', '/app/account', () => <AccountView />],
];

describe('with no wallet provider on the page', () => {
  it.each(VIEWS)('%s renders without looking for a wallet', async (_name, path, view) => {
    inApp(path, view());
    await screen.findByRole('heading', { level: 1 });
    expect(ethereumReads).toBe(0);
    expect(providerRequests).toBe(0);
  });

  it('the application header shows the wallet entry point and still does not look', async () => {
    inApp('/app', <Header variant="app" />);
    await screen.findByRole('button', { name: 'Connect wallet' });
    expect(ethereumReads).toBe(0);
    expect(providerRequests).toBe(0);
  });
});

const SRC = join(process.cwd(), 'src');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/** Production files, relative to `src`, that mention `pattern` in code (comment lines are ignored). */
function filesUsing(pattern: RegExp): string[] {
  return sourceFiles(SRC)
    .map((file) => ({ file: relative(SRC, file), text: readFileSync(file, 'utf8') }))
    .filter(({ file }) => !file.startsWith('testing/'))
    .filter(({ text }) =>
      text.split('\n').some((line) => pattern.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line)),
    )
    .map(({ file }) => file)
    .sort();
}

describe('the only code that can reach a wallet', () => {
  it('reads window.ethereum only in wallet discovery', () => {
    expect(filesUsing(/\.ethereum\b/)).toEqual(['adapters/chain/walletDiscovery.ts']);
  });

  it('requests accounts only in the wallet session', () => {
    expect(filesUsing(/eth_requestAccounts/)).toEqual(['adapters/chain/walletSession.ts']);
  });

  it('sends a transaction only through the anchor adapter', () => {
    expect(filesUsing(/\bwriteContract\b|\bsendTransaction\b|eth_sendTransaction/)).toEqual([
      'adapters/chain/anchorChain.ts',
    ]);
  });

  it('starts wallet discovery only from the wallet picker', () => {
    expect(filesUsing(/discoverWallets\(/)).toEqual([
      'adapters/chain/walletDiscovery.ts',
      'adapters/chain/walletSession.ts',
    ]);
    expect(filesUsing(/\.discover\(/)).toEqual([
      'adapters/chain/walletSession.ts',
      'app/wallet/WalletPanel.tsx',
    ]);
  });
});
