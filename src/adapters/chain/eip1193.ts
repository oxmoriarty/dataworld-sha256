/**
 * Minimal EIP-1193 / EIP-6963 types and helpers for the wallet module. A provider is an
 * untrusted object injected by a browser extension: every value it returns is validated before
 * use, and it never enters React state.
 */

export interface Eip1193Provider {
  request: (args: { method: string; params?: readonly unknown[] | object }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
}

export function isProvider(value: unknown): value is Eip1193Provider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { request?: unknown }).request === 'function'
  );
}

/**
 * Every numeric error code of a provider failure: its own `code` and the codes of wrapped errors
 * (`data.originalError`, `cause`), outermost first. Some wallets report a generic -32603 and
 * nest the real EIP-1193 code.
 */
export function providerErrorCodes(error: unknown): readonly number[] {
  const codes: number[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== 'object' || current === null) break;
    const record = current as { code?: unknown; data?: unknown; cause?: unknown };
    if (typeof record.code === 'number') codes.push(record.code);
    const original = (record.data as { originalError?: unknown } | undefined)?.originalError;
    current = original ?? record.cause;
  }
  return codes;
}

/** `0x...` quantity to a safe integer, or null. */
export function parseHexQuantity(value: unknown): number | null {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]{0,12})$/i.test(value)) return null;
  const n = Number.parseInt(value, 16);
  return Number.isSafeInteger(n) ? n : null;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** First entry of an `eth_accounts` style result, lower-cased, or null when none is valid. */
export function firstAccount(value: unknown): `0x${string}` | null {
  if (!Array.isArray(value)) return null;
  const first: unknown = value[0];
  if (typeof first !== 'string' || !ADDRESS.test(first)) return null;
  return first.toLowerCase() as `0x${string}`;
}
