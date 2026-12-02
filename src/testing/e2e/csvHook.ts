/**
 * E2e-only hook (P3.3): exposes the real worker-backed CSV adapter so Playwright can measure
 * main-thread responsiveness while a 50,000-row file parses in the module worker. Like the auth
 * hook, it exists only in `vite build --mode e2e`.
 */
import type { ParseOptions } from '../../adapters/csv/parseCsv';
import { createCsvWorker, parseCsvFile } from '../../adapters/csv/parseInWorker';

export const E2E_CSV_HOOK_NAME = '__DW_E2E_CSV__';

export interface E2eCsvHook {
  parseCsvFile: (file: Blob, options: ParseOptions) => ReturnType<typeof parseCsvFile>;
  /** Number of real Workers the adapter has constructed; stays 0 if parsing never leaves the page. */
  workersCreated: () => number;
}

export function installE2eCsv(target: Window): void {
  let created = 0;
  const hook: E2eCsvHook = {
    parseCsvFile: (file, options) =>
      parseCsvFile(file, options, () => {
        created++;
        return createCsvWorker();
      }),
    workersCreated: () => created,
  };
  Object.defineProperty(target, E2E_CSV_HOOK_NAME, { value: hook, configurable: true });
}
