import { logError } from '../adapters/log/logger';

/**
 * Logs errors that no boundary can catch (event handlers, timers, rejected promises) through
 * the redacting logger. It does not call `preventDefault`, so the browser's own report of an
 * uncaught error still appears in the developer console. Returns an uninstall function.
 */
export function installGlobalErrorLogging(target: Window = window): () => void {
  const onError = (event: ErrorEvent): void => {
    logError('window', 'uncaught_error', event.error);
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    logError('window', 'unhandled_rejection', event.reason);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
