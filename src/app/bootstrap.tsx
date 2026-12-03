import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../App';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import { logError } from '../adapters/log/logger';
import { installGlobalErrorLogging } from './globalErrorLogging';
import type { CloudUnavailableReason } from './auth/createAppCloud';
import { registerServiceWorker } from './pwa';
import { startAppSession, type AppSession } from './auth/appSession';
import '../index.css';

/** Mounts the app on the page root and starts the session. Shared by every entry point. */
export function mountApp(
  session: AppSession,
  cloud: CloudBackend | null = null,
  cloudUnavailable?: CloudUnavailableReason,
): void {
  const root = document.getElementById('root');
  if (!root) {
    throw new Error('Root element not found');
  }
  installGlobalErrorLogging();
  // React's defaults print the raw error and component stack. These route them through the
  // redacting logger. `ErrorBoundary` logs the errors it catches, so the caught hook is silent.
  createRoot(root, {
    onUncaughtError: (error) => {
      logError('react', 'uncaught_error', error);
    },
    onCaughtError: () => undefined,
    onRecoverableError: (error) => {
      logError('react', 'recoverable_error', error);
    },
  }).render(
    <StrictMode>
      <App
        session={session.store}
        auth={session.auth}
        logout={session.logout}
        completeReset={session.completeReset}
        localData={session.localData}
        {...(cloud ? { cloud } : {})}
        {...(cloudUnavailable ? { cloudUnavailable } : {})}
      />
    </StrictMode>,
  );
  startAppSession(session);
  registerServiceWorker();
}
