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
  /pwd|refresh|authheader|auth_header|token|password|passwd|passphrase|secret|salt|payload|canonical|email|mail|authoriz|cookie|credential|session|jwt|bearer|apikey|api_key|privatekey|private_key|seed|mnemonic|signature|\bkey\b|[a-z]key$|rpc|url|uri|dsn|body|otp|code_?verifier|pkce/i;

// `pass` is a key name only as a whole word or a camelCase tail, so `passed` and `bypass` stay.
const SENSITIVE_PASS_KEY =
  /(?:^|[_.-])pass(?:$|[_.-])|[a-z]Pass(?:$|[A-Z_.-])|(?:^|[_.-])PASS(?:$|[_.-])/;

// Names that, written as `name=value` or `name: value` in free text, mark a short secret.
// The name may follow an underscore, as in `smtp_password` or `db_secret`, which `\b` does not split.
const SECRET_ASSIGNMENT =
  /(?<![A-Za-z0-9])(password|passwd|passphrase|pwd|secret|client_secret|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|private[_-]?key|mnemonic)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&,;]+)/gi;
// `pass` and `seed` are common words, so only `=` counts.
const WEAK_ASSIGNMENT = /(?<![A-Za-z0-9])(pass|seed)(\s*=\s*)("[^"]*"|'[^']*'|[^\s&,;]+)/gi;

// Order matters: URLs first, so an email inside a query string goes with the whole URL.
const SCRUBBERS: readonly (readonly [RegExp, string])[] = [
  [/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[url]'],
  [/\bwww\.\S+/gi, '[url]'],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]*)?/g, '[jwt]'],
  // Authorization headers, with or without a scheme word, before the generic bearer rule.
  [
    /\bauthorization\s*[:=]\s*(?:(?:basic|bearer|digest|token)\s+)?\S+/gi,
    'Authorization: [redacted]',
  ],
  [/\bbearer\s+\S+/gi, 'Bearer [redacted]'],
  // `Basic dXNlcjpwdw==` without a header name. The token must hold a digit, a base64 symbol or a lower-to-upper case change.
  [
    /\b(?:[Bb]asic|BASIC)\s+(?=[A-Za-z0-9+/]*(?:[0-9=+/]|[a-z][A-Z]))[A-Za-z0-9+/]{8,}={0,2}/g,
    'Basic [redacted]',
  ],
  // Supabase API keys. The publishable key is public, but it is scrubbed all the same.
  [/\bsb_(?:secret|publishable)_[\w-]+/gi, '[key]'],
  // A key-looking path segment (letters and digits, 16 or more characters) in a URL without a scheme.
  [/(?<=\/)(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{16,}(?=[/?#\s]|$)/gi, '[key]'],
  [/[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[^\s@<>()[\]",;:]+/g, '[email]'],
  [/\b(?:0x)?[0-9a-f]{32,}\b/gi, '[hex]'],
  [/\b[\w+/=-]{32,}\b/g, '[token]'],
];

/** Makes one string safe to log. */
export function scrubString(value: string): string {
  let out = value
    .replace(SECRET_ASSIGNMENT, `$1$2${REDACTED}`)
    .replace(WEAK_ASSIGNMENT, `$1$2${REDACTED}`);
  for (const [pattern, replacement] of SCRUBBERS) out = out.replace(pattern, replacement);
  // Control characters (log forging, terminal escapes) become spaces, and so do the Unicode line
  // and paragraph separators and the bidirectional controls that can reorder a log line.
  out = out.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
    ' ',
  );
  return out.length > MAX_LOG_STRING ? `${out.slice(0, MAX_LOG_STRING)}...` : out;
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key) || SENSITIVE_PASS_KEY.test(key);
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
