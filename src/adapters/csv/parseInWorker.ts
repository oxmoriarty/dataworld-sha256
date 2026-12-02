/**
 * Parses a CSV file in a module worker. The File is posted to the worker, which reads it, so the
 * text is never copied onto the main thread. Failures of the worker itself become a result, and
 * the worker is always terminated when the parse ends.
 */
import { guardFile, type GuardCode } from './guards';
import type { ParseFailureCode, ParseOptions, ParseResult } from './parseCsv';
import type { WorkerRequest } from './csv.worker';

export type FileParseResult =
  | Extract<ParseResult, { ok: true }>
  | {
      readonly ok: false;
      readonly code: GuardCode | ParseFailureCode | 'worker_failed';
      readonly message: string;
    };

/** Minimal worker surface, so tests can pass a fake. */
export interface CsvWorker {
  onmessage: ((event: MessageEvent<ParseResult>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: WorkerRequest): void;
  terminate(): void;
}

export const createCsvWorker = (): CsvWorker =>
  new Worker(new URL('./csv.worker.ts', import.meta.url), { type: 'module' });

const workerFailed = (detail: string): FileParseResult => ({
  ok: false,
  code: 'worker_failed',
  message: `The background CSV parser stopped (${detail}). Try the import again.`,
});

/** Generous: a 10 MB file parses in well under a second; this only catches a worker that hangs. */
export const WORKER_TIMEOUT_MS = 60_000;

export async function parseCsvFile(
  file: Blob,
  options: ParseOptions,
  makeWorker: () => CsvWorker = createCsvWorker,
  timeoutMs: number = WORKER_TIMEOUT_MS,
): Promise<FileParseResult> {
  const guard = await guardFile(file);
  if (!guard.ok) return guard;
  let worker: CsvWorker;
  try {
    worker = makeWorker();
  } catch {
    return workerFailed('it could not be started');
  }
  return new Promise<FileParseResult>((resolve) => {
    const timer = setTimeout(() => {
      finish(workerFailed(`it did not answer within ${String(Math.round(timeoutMs / 1000))} s`));
    }, timeoutMs);
    const finish = (result: FileParseResult): void => {
      clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      resolve(result);
    };
    worker.onmessage = (event) => {
      finish(event.data);
    };
    worker.onerror = () => {
      finish(workerFailed('it raised an error'));
    };
    worker.onmessageerror = () => {
      finish(workerFailed('its reply could not be read'));
    };
    try {
      worker.postMessage({ file, options });
    } catch {
      finish(workerFailed('the file could not be sent to it'));
    }
  });
}
