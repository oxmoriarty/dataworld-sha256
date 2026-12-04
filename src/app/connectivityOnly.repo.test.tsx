// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryRepositories } from '../adapters/memory/memoryRepositories';
import { buildVerificationBundle, serializeVerificationBundle } from '../core/verifier';
import { ok } from '../core/result';
import { DELETE_ALL_PHRASE } from '../services/storage/deletionWording';
import type { StoredFile } from '../services/storage/types';
import type { StoredFilesChecker } from '../services/storage/reconciliation';
import {
  createCapacityStore,
  createSessionStore,
  createSessionController,
  createWorldStore,
  ProtectedStoresGate,
  ProtectedStoresProvider,
  sessionActions,
  SessionStoreProvider,
  summarizeWorld,
  useProtectedStores,
  worldActions,
  type ProtectedStores,
} from '../state';
import { FakeAuthService } from '../testing/auth';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../testing/eventFixtures';
import { TEST_USER, createFakeCloudBackend } from '../testing/fakeCloud';
import { seedWorld } from '../testing/backupSeed';
import { createSyncedApp } from '../testing/syncedApp';
import { ACCOUNT, CONTRACT, TX_HASH, fakeChain } from '../testing/wallet/fakeAnchorChain';
import { MockProvider } from '../testing/wallet/mockProvider';
import { AuthServiceProvider } from './auth/AuthServiceContext';
import { LogoutControls } from './auth/LogoutControls';
import { CompleteResetProvider, LogoutProvider } from './auth/SessionActionsContext';
import {
  cloudUnavailableReason,
  CONNECTIVITY_ONLY,
  offlineReason,
  type ConnectivityControlId,
} from './connectivityOnly';
import { setPendingEmail, clearHandoff } from './auth/pendingEmail';
import { AnchorEnvironmentContext } from './protected/provenance/anchorEnvironment';
import ProvenanceView from './protected/Provenance';
import { DeleteAllMyData } from './protected/DeleteAllMyData';
import { ImportFlow } from './protected/import/ImportFlow';
import BackupView from './protected/Backup';
import { KeptFiles } from './protected/KeptFiles';
import { StoredFilesCheck } from './protected/StoredFilesCheck';
import AccountView from './protected/Account';
import { VerifierPanel } from './protected/verify/VerifierPanel';
import { Header } from './shell/Header';
import { NOT_ON_DEVICE_TEXT } from './worlds/WorldLoadError';
import ForgotPasswordView from './public/ForgotPassword';
import LoginView from './public/Login';
import RegisterView from './public/Register';
import ResetPasswordView from './public/ResetPassword';
import VerifyEmailView from './public/VerifyEmail';

/**
 * R-16.4 AC1: every control that needs a connection, each rendered with the browser offline. Each
 * must be disabled and point (aria-describedby) at visible text that gives the reason.
 */

let onLine = true;
function setOnline(value: boolean): void {
  onLine = value;
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}
beforeEach(() => {
  onLine = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => onLine);
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  clearHandoff();
  vi.restoreAllMocks();
});

/** The text a disabled control points at. */
function reasonOf(control: HTMLElement): string {
  const ids = (control.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  expect(ids.length, `${control.textContent} has no aria-describedby`).toBeGreaterThan(0);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function expectBlocked(control: HTMLElement, id: ConnectivityControlId, text = offlineReason(id)) {
  expect((control as HTMLButtonElement | HTMLInputElement).disabled).toBe(true);
  expect(reasonOf(control)).toBe(text);
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

const BUNDLE_TEXT = (() => {
  const built = buildVerificationBundle({
    eventType: 'entity_state_change',
    canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
    salt: FIXTURE_SALT,
    eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
    chainId: 84532,
    contract: '0x1234567890abcdef1234567890abcdef12345678',
    submitter: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
  });
  if (!built.ok) throw new Error('fixture must build');
  return serializeVerificationBundle(built.value);
})();

const KEPT: StoredFile = {
  kind: 'source_csv',
  id: 'f1',
  worldId: 'w1',
  role: 'entities',
  name: 'entities.csv',
  sizeBytes: 3,
  sha256: 'a'.repeat(64),
  storagePath: 'u/w1/f1.csv',
  uploadState: 'uploaded',
  createdAt: 1,
};

function keptFilesStores(): ProtectedStores {
  const world = createWorldStore();
  worldActions.setWorlds(world, [
    {
      summary: {
        id: 'w1',
        name: 'Plant',
        entityCount: 0,
        relationshipCount: 0,
        isSynthetic: false,
        datasetHash: '',
      } as never,
      location: 'cloud-synced',
    },
  ]);
  return {
    world,
    capacity: createCapacityStore(),
    cloud: { sourceFiles: { list: () => Promise.resolve(ok([KEPT])), remove: vi.fn() } },
  } as unknown as ProtectedStores;
}

/**
 * The Backup page for a world in the account, online, with `saved` backups already in the account.
 * The cloud backup controls read the connection themselves, so each case only has to go offline.
 */
async function mountBackupPage(saved: number): Promise<void> {
  const held: { stores: ProtectedStores | null } = { stores: null };
  function Probe() {
    const stores = useProtectedStores();
    useEffect(() => {
      held.stores = stores;
    }, [stores]);
    return null;
  }
  const cloud = createFakeCloudBackend().cloud;
  render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(TEST_USER))}>
      <ProtectedStoresProvider cloud={cloud}>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <BackupView />
          </main>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  await waitFor(() => {
    expect(held.stores?.cloud).toBeTruthy();
  });
  const stores = held.stores;
  if (!stores?.cloud) throw new Error('no stores');
  const seeded = await seedWorld(stores.repositories, {
    worldId: crypto.randomUUID(),
    idOf: () => crypto.randomUUID(),
    ids: {
      scenario: crypto.randomUUID(),
      result: crypto.randomUUID(),
      report: crypto.randomUUID(),
    },
  });
  for (let i = 0; i < saved; i += 1) {
    const r = await stores.cloud.backups.save({
      worldId: seeded.world.id,
      worldName: seeded.world.name,
      bytes: new TextEncoder().encode('{"format":"dataworld.backup"}'),
      gzip: false,
    });
    if (r.status !== 'stored') throw new Error('seed backup');
  }
  act(() => {
    worldActions.addWorld(stores.world, summarizeWorld(seeded.world), 'cloud-synced');
  });
  await screen.findByTestId('counts');
  if (saved > 0) {
    await userEvent.setup().click(button('Refresh cloud backups'));
    await screen.findByTestId('cloud-backup');
  } else await screen.findByTestId('cloud-backups-empty');
}

const ANCHOR_EVENT_ID = '11111111-1111-4111-8111-111111111111';

/**
 * The Provenance view with one saved record, a connected wallet and a scripted chain, online. The
 * three anchoring controls read the connection themselves, so each case only has to go offline.
 */
async function mountAnchoring(options: { pendingTransaction: boolean }): Promise<void> {
  const held: { stores: ProtectedStores | null } = { stores: null };
  function Probe() {
    const stores = useProtectedStores();
    useEffect(() => {
      held.stores = stores;
    }, [stores]);
    return null;
  }
  const chain = fakeChain();
  if (options.pendingTransaction) chain.script.receipt = ok(null);
  const cloud = createFakeCloudBackend().cloud;
  const tree = () => (
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(TEST_USER))}>
      <ProtectedStoresProvider cloud={cloud}>
        <ProtectedStoresGate>
          <Probe />
          <AnchorEnvironmentContext
            value={{
              available: true,
              createChain: () => chain,
              createVerifier: () => () => Promise.reject(new Error('unused')),
            }}
          >
            <main>
              <ProvenanceView />
            </main>
          </AnchorEnvironmentContext>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>
  );
  const view = render(tree());
  await screen.findByTestId('no-events');
  const stores = held.stores;
  if (stores === null) throw new Error('no stores');
  const saved = await stores.repositories.provenance.appendEvent({
    id: ANCHOR_EVENT_ID,
    type: 'entity_state_change',
    worldId: null,
    entityKey: 'a',
    schemaVersion: 1,
    canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
    salt: FIXTURE_SALT,
    eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  });
  if (!saved.ok) throw new Error('seed');
  if (options.pendingTransaction) {
    await stores.repositories.provenance.addTransaction(ANCHOR_EVENT_ID, {
      id: '22222222-2222-4222-8222-222222222222',
      txHash: TX_HASH,
      chainId: 84532,
      contract: CONTRACT,
      submitter: ACCOUNT,
      submittedAt: Math.floor(Date.now() / 1000) - 30,
      receipt: 'pending',
    });
  }
  view.unmount();
  render(tree());
  await screen.findByTestId('event-card');
  const remounted = held.stores;
  if (remounted === null) throw new Error('no stores after remount');
  await act(async () => {
    await remounted.wallet.connect({
      id: 'w',
      name: 'Mock wallet',
      icon: null,
      rdns: null,
      source: 'eip6963',
      provider: new MockProvider({ accounts: [ACCOUNT] }),
    });
  });
}

/** Renders the control (online), moves it to the state where the control shows, then goes offline. */
const CASES: Record<ConnectivityControlId, () => void | Promise<void>> = {
  register() {
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <RegisterView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    expectBlocked(button('Create account'), 'register');
  },
  verifyEmail() {
    setPendingEmail('ada@example.com');
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <VerifyEmailView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    expectBlocked(button('Verify email'), 'verifyEmail');
  },
  resendCode() {
    setPendingEmail('ada@example.com');
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <VerifyEmailView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    expectBlocked(button('Resend code'), 'resendCode');
  },
  login() {
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <LoginView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    expectBlocked(button('Log in'), 'login');
  },
  forgotPassword() {
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <ForgotPasswordView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    expectBlocked(button('Send reset email'), 'forgotPassword');
  },
  async resetPassword() {
    const auth = new FakeAuthService();
    const store = createSessionStore(sessionActions.initializing());
    const controller = createSessionController({
      auth,
      network: { isOnline: () => true, subscribe: () => () => undefined },
      store,
    });
    await controller.start();
    act(() => {
      auth.simulateRecoveryLink();
    });
    window.history.replaceState(null, '', '/reset-password');
    render(
      <SessionStoreProvider store={store}>
        <AuthServiceProvider auth={auth}>
          <CompleteResetProvider completeReset={(p) => controller.completePasswordReset(p)}>
            <ResetPasswordView />
          </CompleteResetProvider>
        </AuthServiceProvider>
      </SessionStoreProvider>,
    );
    setOnline(false);
    expectBlocked(button('Change password'), 'resetPassword');
    controller.dispose();
  },
  async signOutAll() {
    const user = userEvent.setup();
    render(
      <LogoutProvider logout={() => Promise.resolve(ok(undefined))}>
        <LogoutControls />
      </LogoutProvider>,
    );
    await user.click(button('Sign out of all devices'));
    const confirm = button('Confirm sign out of all devices');
    setOnline(false);
    expectBlocked(confirm, 'signOutAll');
    // Ending the session on this device never needs the service.
    expect(button('Sign out').disabled).toBe(false);
    await user.click(button('Cancel'));
    expectBlocked(button('Sign out of all devices'), 'signOutAll');
  },
  async accountName() {
    const auth = new FakeAuthService();
    auth.setStoredSession('user-1');
    render(
      <AuthServiceProvider auth={auth}>
        <LogoutProvider logout={() => Promise.resolve(ok(undefined))}>
          <AccountView />
        </LogoutProvider>
      </AuthServiceProvider>,
    );
    await screen.findByLabelText('Full name');
    setOnline(false);
    expectBlocked(button('Save name'), 'accountName');
  },
  async accountPassword() {
    const auth = new FakeAuthService();
    auth.setStoredSession('user-1');
    render(
      <AuthServiceProvider auth={auth}>
        <LogoutProvider logout={() => Promise.resolve(ok(undefined))}>
          <AccountView />
        </LogoutProvider>
      </AuthServiceProvider>,
    );
    await screen.findByLabelText('Full name');
    setOnline(false);
    expectBlocked(button('Change password'), 'accountPassword');
  },
  async syncNow() {
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <Header variant="app" />
      </app.Wrapper>,
    );
    await screen.findByRole('button', { name: 'Sync now' });
    setOnline(false);
    const control = button('Sync now');
    expect(control.disabled).toBe(true);
    expect(reasonOf(control)).toBe(offlineReason('syncNow'));
  },
  keepOriginalCsv() {
    render(
      <ImportFlow
        repository={createInMemoryRepositories().worlds}
        parseFile={() => Promise.reject(new Error('unused'))}
        sourceFiles={{ retain: vi.fn() } as never}
      />,
    );
    const box = screen.getByRole<HTMLInputElement>('checkbox', {
      name: CONNECTIVITY_ONLY.keepOriginalCsv.label,
    });
    expect(box.disabled).toBe(false);
    setOnline(false);
    expectBlocked(box, 'keepOriginalCsv');
    expect(box.checked).toBe(false);
  },
  async keptFiles() {
    const user = userEvent.setup();
    render(<KeptFiles stores={keptFilesStores()} />);
    await user.click(await screen.findByRole('button', { name: 'Delete kept file entities.csv' }));
    const confirm = button('Confirm delete of entities.csv');
    setOnline(false);
    expectBlocked(confirm, 'keptFiles');
    expectBlocked(button('Delete kept file entities.csv'), 'keptFiles');
  },
  async saveCloudBackup() {
    await mountBackupPage(0);
    const save = button('Save backup to my account');
    await waitFor(() => {
      expect(save.disabled).toBe(false);
    });
    setOnline(false);
    expectBlocked(save, 'saveCloudBackup');
    // The local download never needs the service.
    expect(button('Download backup').disabled).toBe(false);
  },
  async cloudBackupList() {
    await mountBackupPage(1);
    setOnline(false);
    expectBlocked(button('Refresh cloud backups'), 'cloudBackupList');
  },
  async cloudBackupDownload() {
    await mountBackupPage(1);
    setOnline(false);
    const download = screen.getByRole<HTMLButtonElement>('button', {
      name: /^Download cloud backup/,
    });
    const restore = screen.getByRole<HTMLButtonElement>('button', {
      name: /^Restore from cloud backup/,
    });
    expectBlocked(download, 'cloudBackupDownload');
    expectBlocked(restore, 'cloudBackupDownload');
  },
  async cloudBackupDelete() {
    const user = userEvent.setup();
    await mountBackupPage(1);
    await user.click(screen.getByRole('button', { name: /^Delete cloud backup/ }));
    const confirm = button('Confirm delete of cloud backup');
    setOnline(false);
    expectBlocked(confirm, 'cloudBackupDelete');
    expectBlocked(
      screen.getByRole<HTMLButtonElement>('button', { name: /^Delete cloud backup/ }),
      'cloudBackupDelete',
    );
  },
  checkStoredFiles() {
    const checker: StoredFilesChecker = {
      check: vi.fn(),
      cleanUp: vi.fn(),
    };
    render(<StoredFilesCheck checker={checker} />);
    setOnline(false);
    expectBlocked(button('Check stored files'), 'checkStoredFiles');
  },
  async deleteAllMyData() {
    const user = userEvent.setup();
    render(
      <DeleteAllMyData
        stores={{ cloud: {}, capacity: createCapacityStore() } as unknown as ProtectedStores}
        onDeleted={() => undefined}
      />,
    );
    await user.click(button('Delete all my data'));
    await user.type(screen.getByRole('textbox'), DELETE_ALL_PHRASE);
    setOnline(false);
    expectBlocked(button('Confirm delete all my data'), 'deleteAllMyData');
    await user.click(button('Cancel'));
    expectBlocked(button('Delete all my data'), 'deleteAllMyData');
  },
  async anchorSubmit() {
    await mountAnchoring({ pendingTransaction: false });
    const submit = button('Submit to Base Sepolia');
    await waitFor(() => {
      expect(submit.disabled).toBe(false);
    });
    setOnline(false);
    expectBlocked(submit, 'anchorSubmit');
    // The reason sits in the list that also names the other reasons, and here it is the only one.
    expect(screen.getByTestId('submit-reasons').textContent).toBe(offlineReason('anchorSubmit'));
  },
  async anchorReceiptCheck() {
    await mountAnchoring({ pendingTransaction: true });
    await waitFor(() => {
      expect(button('Check receipt again').disabled).toBe(false);
    });
    setOnline(false);
    expectBlocked(button('Check receipt again'), 'anchorReceiptCheck');
  },
  async anchorRecover() {
    await mountAnchoring({ pendingTransaction: false });
    await waitFor(() => {
      expect(button('Find an existing anchor').disabled).toBe(false);
    });
    setOnline(false);
    expectBlocked(button('Find an existing anchor'), 'anchorRecover');
  },
  async verifyOnChain() {
    const user = userEvent.setup();
    render(
      <VerifierPanel
        unavailableReason={null}
        online={false}
        verify={() => Promise.reject(new Error('unused'))}
      />,
    );
    await user.upload(
      screen.getByLabelText('Verification bundle file'),
      new File([BUNDLE_TEXT], 'bundle.json', { type: 'application/json' }),
    );
    await screen.findByText('Bundle loaded');
    expectBlocked(button('Check on Base Sepolia'), 'verifyOnChain');
  },
};

describe('connectivity-only controls (R-16.4 AC1)', () => {
  it('the case table lists exactly the registry', () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(CONNECTIVITY_ONLY).sort());
  });

  it.each(Object.keys(CASES) as ConnectivityControlId[])(
    '%s is disabled offline, with a reason',
    async (id) => {
      await CASES[id]();
    },
  );

  it('enables the control again when the connection returns', () => {
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <LoginView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    expect(button('Log in').disabled).toBe(true);
    setOnline(true);
    expect(button('Log in').disabled).toBe(false);
    expect(button('Log in').getAttribute('aria-describedby')).toBeNull();
  });

  it('uses a separate reason when the browser is online but the service is not', () => {
    for (const id of Object.keys(CONNECTIVITY_ONLY) as ConnectivityControlId[]) {
      expect(cloudUnavailableReason(id)).toContain('The cloud service is unavailable.');
      expect(cloudUnavailableReason(id)).not.toBe(offlineReason(id));
      expect(offlineReason(id)).toMatch(/^You are offline\. .+ needs a connection\.$/);
    }
  });

  it('says "cloud service unavailable" on a control when the last sync could not reach the service', async () => {
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <Header variant="app" />
      </app.Wrapper>,
    );
    await screen.findByRole('button', { name: 'Sync now' });
    act(() => {
      app.stores().sync.setState((s) => ({ ...s, status: 'cloud_unavailable' }));
    });
    const control = button('Sign out of all devices');
    expectBlocked(control, 'signOutAll', cloudUnavailableReason('signOutAll'));
    // "Sync now" is how the user retries, so it stays available.
    expect(button('Sync now').disabled).toBe(false);
  });

  it('keeps the offline reasons free of claims that cloud or chain work happens offline', () => {
    for (const id of Object.keys(CONNECTIVITY_ONLY) as ConnectivityControlId[]) {
      expect(offlineReason(id)).not.toMatch(/saved|synced to|will sync/i);
    }
  });

  it('has no accessibility violations on a blocked form', async () => {
    render(
      <AuthServiceProvider auth={new FakeAuthService()}>
        <LoginView />
      </AuthServiceProvider>,
    );
    setOnline(false);
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

/**
 * R-16.4 lists capabilities, not components. Each one is either a control in the registry or has
 * no control in this version, and the reason is recorded here so a new control cannot slip in.
 */
describe('R-16.4 coverage', () => {
  const COVERAGE: Record<string, readonly ConnectivityControlId[] | string> = {
    registration: ['register'],
    'email verification': ['verifyEmail', 'resendCode'],
    login: ['login'],
    'password recovery': ['forgotPassword', 'resetPassword'],
    'server-side logout and sign out of all devices': ['signOutAll'],
    'cloud synchronization': ['syncNow'],
    'cloud persistence': ['accountName', 'accountPassword', 'deleteAllMyData'],
    'Storage uploads and downloads': [
      'keepOriginalCsv',
      'keptFiles',
      'checkStoredFiles',
      'cloudBackupList',
      'cloudBackupDownload',
      'cloudBackupDelete',
    ],
    'backups saved to cloud': ['saveCloudBackup'],
    'wallet transactions': ['anchorSubmit'],
    'anchor recovery from chain logs': ['anchorRecover'],
    'wallet connection':
      'not listed: connecting only talks to the wallet extension (eth_requestAccounts, eth_chainId) and never to this app or its cloud, so it works offline',
    'on-chain verification': ['verifyOnChain'],
    'receipt checks': ['anchorReceiptCheck'],
    'fetching worlds not in the cache':
      'not a control: opening a world that is not on this device shows WORLD_NOT_ON_DEVICE',
  };

  it('maps every capability to registry controls or a recorded reason', () => {
    const used = new Set<string>();
    for (const [capability, value] of Object.entries(COVERAGE)) {
      if (typeof value === 'string') expect(value.length, capability).toBeGreaterThan(10);
      else for (const id of value) used.add(id);
    }
    // Sync now and the others each appear; nothing in the registry is unaccounted for.
    expect([...used].sort()).toEqual(Object.keys(CONNECTIVITY_ONLY).sort());
  });

  it('every useConnectionGate call names a registry entry, and every entry is used', () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(join(process.cwd(), 'src'));
    const used = new Set<string>();
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(/useConnectionGate\('(\w+)'\)/g)) {
        used.add(match[1] ?? '');
      }
    }
    // `syncNow` and `verifyOnChain` use the browser flag directly, with the same wording.
    for (const id of used) expect(Object.keys(CONNECTIVITY_ONLY)).toContain(id);
    const direct = new Set(['syncNow', 'verifyOnChain']);
    for (const id of Object.keys(CONNECTIVITY_ONLY)) {
      if (!direct.has(id)) expect(used.has(id), id).toBe(true);
    }
  });

  it('opening a world that is not on this device says so', () => {
    expect(NOT_ON_DEVICE_TEXT).toContain('not on this device');
    expect(NOT_ON_DEVICE_TEXT).toContain('you are offline');
  });
});
