/** Module worker: decodes a CSV file as UTF-8 and parses it off the main thread. */
import { parseCsvText, type ParseOptions, type ParseResult } from './parseCsv';

export interface WorkerRequest {
  readonly file: Blob;
  readonly options: ParseOptions;
}

async function run({ file, options }: WorkerRequest): Promise<ParseResult> {
  let text: string;
  try {
    // Fatal decoding: the main-thread guard only sniffs the start of the file.
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch (e) {
    // Same code as the main-thread guard, so the UI treats both the same way.
    const invalid = e instanceof TypeError;
    return {
      ok: false,
      code: 'not_text',
      message: invalid
        ? 'This file is not valid UTF-8 text. Save it as UTF-8 CSV and try again.'
        : 'The browser could not read this file.',
    };
  }
  return parseCsvText(text, options);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void run(event.data).then((result) => {
    self.postMessage(result);
  });
};
