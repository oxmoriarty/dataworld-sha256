import { createServiceWorkerClient, type ServiceWorkerClient } from './serviceWorkerClient';

/** Null where service workers do not exist (tests, old browsers, non-secure contexts). */
export const serviceWorkerClient: ServiceWorkerClient | null =
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator
    ? createServiceWorkerClient({
        container: navigator.serviceWorker,
        reload: () => {
          window.location.reload();
        },
      })
    : null;

/** Registers the worker in production builds only, so development is never cached. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !serviceWorkerClient) return;
  const client = serviceWorkerClient;
  const start = (): void => {
    client.register().catch(() => {
      // The app works without a worker. Offline support is simply unavailable.
    });
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
