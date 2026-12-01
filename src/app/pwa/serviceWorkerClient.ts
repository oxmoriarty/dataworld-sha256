import { createStore, type ReadableStore } from '../../state/store';
import {
  REQUEST_SESSION_MESSAGE,
  SESSION_MESSAGE,
  SKIP_WAITING_MESSAGE,
  isMessageOfType,
} from '../../sw/messages';

export interface UpdateState {
  /** A new version is installed and waiting. Nothing happens until the user chooses to update. */
  readonly updateReady: boolean;
}

export interface ServiceWorkerClient {
  readonly updates: ReadableStore<UpdateState>;
  register: () => Promise<void>;
  /** Called by the user's explicit choice. Reloads only after the new worker takes control. */
  applyUpdate: () => void;
  /** Hides the prompt for this page load. The waiting version stays installed. */
  dismissUpdate: () => void;
  /** Tells the worker whether this window has an authenticated session (runtime-cache gate). */
  setAuthenticated: (authenticated: boolean) => void;
}

interface Options {
  container: ServiceWorkerContainer;
  reload: () => void;
  scriptUrl?: string;
}

/**
 * Page side of the offline shell (design 5.7, R-16.1 AC3). It registers the worker, reports
 * when an update is waiting, and reloads only after the user asked to update.
 */
export function createServiceWorkerClient({
  container,
  reload,
  scriptUrl = '/sw.js',
}: Options): ServiceWorkerClient {
  const store = createStore<UpdateState>({ updateReady: false });
  let registration: ServiceWorkerRegistration | undefined;
  let userRequestedUpdate = false;
  let authenticated = false;

  const announce = (): void => {
    container.controller?.postMessage({ type: SESSION_MESSAGE, authenticated });
  };

  const checkWaiting = (): void => {
    // A waiting worker with no current controller is the first install, not an update.
    if (registration?.waiting && container.controller) store.setState({ updateReady: true });
  };

  container.addEventListener('controllerchange', () => {
    if (userRequestedUpdate) {
      userRequestedUpdate = false;
      reload();
      return;
    }
    announce();
  });

  container.addEventListener('message', (event) => {
    if (isMessageOfType(event.data, REQUEST_SESSION_MESSAGE)) announce();
  });

  return {
    updates: store,
    async register() {
      const reg = await container.register(scriptUrl, { scope: '/' });
      registration = reg;
      checkWaiting();
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        installing?.addEventListener('statechange', () => {
          if (installing.state === 'installed') checkWaiting();
        });
      });
      announce();
    },
    applyUpdate() {
      const waiting = registration?.waiting;
      if (!waiting) return;
      userRequestedUpdate = true;
      waiting.postMessage({ type: SKIP_WAITING_MESSAGE });
    },
    dismissUpdate() {
      store.setState({ updateReady: false });
    },
    setAuthenticated(next) {
      authenticated = next;
      announce();
    },
  };
}
