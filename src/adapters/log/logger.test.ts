import { afterEach, describe, expect, it, vi } from 'vitest';
import { logError, logWarn } from './logger';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('logger', () => {
  it('writes redacted output only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('boom for ada@example.com at https://rpc.example/KEY123456');
    failure.stack = 'Error: boom\n    at secretFunction (https://app.example/a.js:1:1)';

    logWarn('sync', 'paused ada@example.com', { token: 'abc', status: 429, note: 'a@b.co' });
    logError('chain', 'rpc_failed', failure, { rpcUrl: 'https://rpc.example/KEY123456' });
    logError('chain', 'rpc_failed', 'password hunter2');

    const written = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    for (const leaked of [
      'ada@example.com',
      'abc"',
      'a@b.co',
      'KEY123456',
      'secretFunction',
      'hunter2',
      'boom',
    ]) {
      expect(written).not.toContain(leaked);
    }
    expect(written).toContain('"errorName":"Error"');
    expect(written).toContain('429');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(2);
  });
});
