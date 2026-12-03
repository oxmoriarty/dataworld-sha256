/**
 * Log redaction (R-19.2 AC3, design 12.x). Pure. Logs carry a scope, a short code and a few
 * primitive facts. They never carry tokens, passwords, SMTP credentials, salts, canonical
 * payloads, emails, keys or URLs with credentials. Two layers enforce that:
 *
 * 1. Keys: a context field whose name looks sensitive is replaced, whatever its value.
 * 2. Values: strings are scrubbed of emails, URLs, JWTs, bearer tokens, long hex and long
 *    token-like runs, then truncated. Objects and arrays are never walked; they log as a marker.
 *
 * Caught errors are reduced to a constructor-style name. Their message and stack are dropped
 * because library messages (viem, supabase-js, PostgREST) echo URLs, request bodies and rows.
 */

export type LogValue = string | number | boolean | null | undefined;
export type LogContext = Readonly<Record<string, unknown>>;
export type SafeContext = Readonly<Record<string, string | number | boolean | null>>;

export const REDACTED = '[redacted]';
export const MAX_LOG_STRING = 120;
const MAX_FIELDS = 20;

const SENSITIVE_KEY =
  /token|password|passwd|passphrase|secret|salt|payload|canonical|email|mail|authoriz|cookie|credential|session|jwt|bearer|apikey|api_key|privatekey|private_key|seed|mnemonic|signature|\bkey\b|[a-z]key$|rpc|url|uri|dsn|body|otp|code_?verifier|pkce/i;

// Order matters: URLs first, so an email inside a query string goes with the whole URL.
const SCRUBBERS: readonly (readonly [RegExp, string])[] = [
  [/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[url]'],
  [/\bwww\.\S+/gi, '[url]'],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]*)?/g, '[jwt]'],
  [/\bbearer\s+\S+/gi, 'Bearer [redacted]'],
  [/[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[^\s@<>()[\]",;:]+/g, '[email]'],
  [/\b(?:0x)?[0-9a-f]{32,}\b/gi, '[hex]'],
  [/\b[\w+/=-]{32,}\b/g, '[token]'],
];

/** Makes one string safe to log. */
export function scrubString(value: string): string {
  let out = value;
  for (const [pattern, replacement] of SCRUBBERS) out = out.replace(pattern, replacement);
  // Control characters (log forging, terminal escapes) become spaces.
  // eslint-disable-next-line no-control-regex
  out = out.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return out.length > MAX_LOG_STRING ? `${out.slice(0, MAX_LOG_STRING)}...` : out;
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

function safeValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  switch (typeof value) {
    case 'string':
      return scrubString(value);
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'boolean':
      return value;
    case 'bigint':
      return '[bigint]';
    default:
      // Objects, arrays, functions and symbols can hold anything. They are never serialized.
      return '[object]';
  }
}

/** Reduces a context to scrubbed primitives. Sensitive keys keep their name, not their value. */
export function sanitizeContext(context: LogContext | undefined): SafeContext {
  const out: Record<string, string | number | boolean | null> = {};
  if (context === undefined) return out;
  let count = 0;
  for (const key of Object.keys(context)) {
    if (count++ >= MAX_FIELDS) break;
    const safeKey = scrubString(key).slice(0, 40);
    out[safeKey] = isSensitiveKey(key) ? REDACTED : safeValue(context[key]);
  }
  return out;
}

/**
 * Names the kind of a thrown value and nothing else: `TypeError`, `QuotaExceededError`,
 * `non-error`. The name is accepted only if it looks like an identifier.
 */
export function describeError(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'non-error';
  const name = (error as { name?: unknown }).name;
  return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) ? name : 'Error';
}

/** Scopes and codes are chosen by the code base, but they get the same scrub as data. */
export function safeLabel(label: string): string {
  return scrubString(label).replace(/\s+/g, '_').slice(0, 60);
}
