import { describe, expect, it } from 'vitest';
import { parseCsvText, type ParseResult } from './parseCsv';
import { parseCsvFile, type CsvWorker } from './parseInWorker';

type Behaviour = 'ok' | 'error' | 'silent' | 'throw-on-create' | 'throw-on-post';

function fake(behaviour: Behaviour) {
  const state = { terminated: 0 };
  const make = (): CsvWorker => {
    if (behaviour === 'throw-on-create') throw new Error('no worker');
    const w: CsvWorker = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage: (req) => {
        if (behaviour === 'throw-on-post') throw new Error('clone');
        void req.file.text().then((t) => {
          if (behaviour === 'silent') return;
          if (behaviour === 'error') w.onerror?.({} as ErrorEvent);
          else w.onmessage?.({ data: parseCsvText(t, req.options) } as MessageEvent<ParseResult>);
        });
      },
      terminate: () => {
        state.terminated++;
      },
    };
    return w;
  };
  return { make, state };
}

const file = (s: string): Blob => new Blob([s]);

describe('parseCsvFile', () => {
  it('gives up on a worker that never answers, and terminates it', async () => {
    const f = fake('silent');
    const r = await parseCsvFile(file('a,b\n1,2'), { header: true }, f.make, 20);
    expect(r).toMatchObject({ ok: false, code: 'worker_failed' });
    expect(f.state.terminated).toBe(1);
  });

  it('parses through the worker and terminates it', async () => {
    const f = fake('ok');
    const r = await parseCsvFile(file('a,b\n1,2'), { header: true }, f.make);
    expect(r.ok && r.table.rows).toEqual([{ row: 2, cells: ['1', '2'] }]);
    expect(f.state.terminated).toBe(1);
  });

  it('rejects guarded files without starting a worker', async () => {
    const f = fake('ok');
    const r = await parseCsvFile(new Blob([]), { header: true }, f.make);
    expect(r).toMatchObject({ ok: false, code: 'file_empty' });
    expect(f.state.terminated).toBe(0);
  });

  it.each(['error', 'throw-on-create', 'throw-on-post'] as const)(
    'turns a worker failure (%s) into a result',
    async (b) => {
      const f = fake(b);
      const r = await parseCsvFile(file('a\n1'), { header: true }, f.make);
      expect(r).toMatchObject({ ok: false, code: 'worker_failed' });
      expect(r.ok ? '' : r.message.toLowerCase()).not.toContain('quota');
      expect(f.state.terminated).toBe(b === 'throw-on-create' ? 0 : 1);
    },
  );
});
