/**
 * Prototype-safe JSON parsing for text that crosses a trust boundary (verification bundles,
 * R-19.3, design 10.7). `JSON.parse` already creates `__proto__` as an own data property and
 * never calls the setter, but a later spread, `Object.assign` or merge could. Text with such a
 * key is therefore rejected outright: no Data World payload or bundle has one. Nesting is
 * capped and walked without recursion, so a hostile document cannot overflow the stack.
 */
import { MAX_DEPTH } from './canonicalJson';

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__']);

export type SafeJsonFailure = 'invalid_json' | 'forbidden_key' | 'too_deep';

export type SafeJsonResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: SafeJsonFailure };

export function parseJsonSafely(text: string, maxDepth: number = MAX_DEPTH): SafeJsonResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Syntax errors, and engine limits on absurd nesting (RangeError).
    return { ok: false, reason: 'invalid_json' };
  }
  const stack: { node: unknown; depth: number }[] = [{ node: value, depth: 0 }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (next === undefined) break;
    const { node, depth } = next;
    if (typeof node !== 'object' || node === null) continue;
    if (depth >= maxDepth) return { ok: false, reason: 'too_deep' };
    if (Array.isArray(node)) {
      for (const child of node as unknown[]) stack.push({ node: child, depth: depth + 1 });
      continue;
    }
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_KEYS.has(key)) return { ok: false, reason: 'forbidden_key' };
      stack.push({ node: (node as Record<string, unknown>)[key], depth: depth + 1 });
    }
  }
  return { ok: true, value };
}
