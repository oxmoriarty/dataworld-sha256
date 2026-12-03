import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../App';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import { registerServiceWorker } from './pwa';
import { startAppSession, type AppSession } from './auth/appSession';
import '../index.css';

/** Mounts the app on the page root and starts the session. Shared by every entry point. */
export function mountApp(session: AppSession, cloud: CloudBackend | null = null): void {
  const root = document.getElementById('root');
  if (!root) {
    throw new Error('Root element not found');
  }
  createRoot(root).render(
    <StrictMode>
      <App
        session={session.store}
        auth={session.auth}
        logout={session.logout}
        completeReset={session.completeReset}
        localData={session.localData}
        {...(cloud ? { cloud } : {})}
      />
    </StrictMode>,
  );
  startAppSession(session);
  registerServiceWorker();
}
