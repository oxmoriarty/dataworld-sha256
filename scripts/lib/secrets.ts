/**
 * Secret scanner rules and file walker (P1.3, R-13.5 AC2 and AC5, R-19.7 AC3).
 *
 * Rules are plain data in `SECRET_RULES`. To add a pattern: add an entry, then add a positive and
 * a negative case to `secrets.test.ts`. Findings never include the matched text: only the file,
 * line, rule id and a fixed description are reported, so a CI log can never leak a credential.
 *
 * Public configuration is not a secret and is never matched: the Supabase project URL,
 * `sb_publishable_` keys, the registry address and the RPC URL. `VITE_` variables are checked by
 * name against `VITE_ALLOWED_NAMES` and a list of secret-looking words.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface Finding {
  file: string;
  /** 1-based line, or 0 for whole-file findings. */
  line: number;
  rule: string;
  description: string;
}

interface LineMatch {
  /** The matched text. Only used for allow-list checks, never printed. */
  value: string;
}

interface SecretRule {
  id: string;
  description: string;
  /** Returns a match for the line, or null. May apply allow-list logic. */
  test: (line: string) => LineMatch | null;
}

/** Placeholder values that are documentation, not credentials. */
const PLACEHOLDER =
  /^(?:<[^>]*>|\$\{[^}]*\}|\$[A-Z_]+|%[A-Z_]+%|x{3,}|\*{3,}|\.{3,}|…|your[-_ ].*|example.*|placeholder.*|changeme|change-me|redacted|dummy.*|todo|tbd|none|null|undefined|process\.env.*|import\.meta\.env.*)$/i;

function isPlaceholder(value: string): boolean {
  const v = value.trim().replace(/^["'`]|["'`]$/g, '');
  return v.length === 0 || PLACEHOLDER.test(v) || /^(?:x+|X+|\*+|<.*>)$/.test(v);
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Environment variable names that are public configuration by design (design.md 8.x, R-13.5 AC1). */
export const VITE_ALLOWED_NAMES = new Set([
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'VITE_REGISTRY_ADDRESS',
  'VITE_BASE_RPC_URL',
  // Build switch for cloud worlds (docs/cloud-mode.md). A public on/off flag, not a credential.
  'VITE_CLOUD_WORLDS',
]);

const VITE_SECRET_WORD =
  /(?:^|_)(?:SECRET|SERVICE_?ROLE|PRIVATE|PASS|PASSWORD|PASSWD|MNEMONIC|SEED|JWT|TOKEN|SMTP|API_?KEY|ACCESS_?KEY|DB_?URL|DATABASE_?URL)(?:_|$)/;

const MNEMONIC_LENGTHS = new Set([12, 15, 18, 21, 24]);

export const SECRET_RULES: SecretRule[] = [
  {
    id: 'supabase-secret-key',
    description: 'Supabase secret key (sb_secret_ prefix)',
    test: (line) => {
      for (const m of line.matchAll(/\bsb_secret_[A-Za-z0-9_-]{16,}/g)) {
        const body = m[0].slice('sb_secret_'.length);
        if (!isPlaceholder(body) && !/^[xX_.-]+$/.test(body)) return { value: m[0] };
      }
      return null;
    },
  },
  {
    id: 'service-role-jwt',
    description:
      'JWT-shaped credential that is a service_role token or whose role cannot be shown to be anon',
    test: (line) => {
      for (const m of line.matchAll(
        /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
      )) {
        const payload = decodeJwtPayload(m[0]);
        // The legacy public anon key is a JWT whose role is `anon`. Anything else is treated as
        // a credential, including tokens that cannot be decoded (fail closed).
        if (payload?.role !== 'anon') return { value: m[0] };
      }
      return null;
    },
  },
  {
    id: 'private-key-block',
    description: 'Private key block (PEM or OpenSSH)',
    test: (line) => {
      const m = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.exec(line);
      return m ? { value: m[0] } : null;
    },
  },
  {
    id: 'wallet-private-key',
    description: 'Wallet private key assignment (64 hex characters)',
    test: (line) => {
      const m =
        /\b[\w-]*(?:private[_-]?key|priv[_-]?key|secret[_-]?key)[\w-]*["'`]?\s*[:=]\s*["'`]?(?:0x)?[0-9a-fA-F]{64}\b/i.exec(
          line,
        );
      return m ? { value: m[0] } : null;
    },
  },
  {
    id: 'wallet-mnemonic',
    description: 'Wallet mnemonic or seed phrase assignment (12 to 24 words)',
    test: (line) => {
      const m =
        /\b[\w-]*(?:mnemonic|seed[_-]?phrase|recovery[_-]?phrase|secret[_-]?recovery[_-]?phrase)[\w-]*["'`]?\s*[:=]\s*["'`]([a-z]+(?: [a-z]+){11,23})["'`]/i.exec(
          line,
        );
      if (!m?.[1]) return null;
      const words = m[1].trim().split(/\s+/);
      return MNEMONIC_LENGTHS.has(words.length) && words.every((w) => /^[a-z]{3,8}$/i.test(w))
        ? { value: m[1] }
        : null;
    },
  },
  {
    id: 'smtp-credential',
    description: 'SMTP password or app-password assignment with a value',
    test: (line) => {
      const key =
        /(?:^|[^A-Za-z0-9])((?:vite_)?(?:smtp[_-]?pass(?:word)?|(?:google[_-]?|gmail[_-]?)?app[_-]?pass(?:word)?))["'`]?\s*[:=]\s*(.*)$/i;
      const m = key.exec(line);
      if (!m) return null;
      const rest = (m[2] ?? '').trim();
      // Quoted literal value, or an unquoted dotenv/YAML value up to a comment or line end.
      const quoted = /^["'`]([^"'`]{4,})["'`]/.exec(rest);
      const raw = quoted?.[1] ?? rest.replace(/\s+#.*$/, '').replace(/[,;]$/, '');
      if (isPlaceholder(raw)) return null;
      // Code references such as `smtpPass: string`, `SMTP_PASSWORD = readEnv()` are not literals.
      if (!quoted && /^[A-Za-z_$][\w$.]*(?:\(.*\))?$/.test(raw) && !/^[A-Za-z0-9]{8,}$/.test(raw)) {
        return null;
      }
      if (!quoted && raw.length < 4) return null;
      return { value: raw };
    },
  },
  {
    id: 'vite-secret',
    description:
      'VITE_ variable that holds or names a secret (VITE_ values are shipped to browsers)',
    test: (line) => {
      for (const m of line.matchAll(/\bVITE_[A-Z0-9_]+/g)) {
        const name = m[0];
        if (VITE_ALLOWED_NAMES.has(name)) continue;
        if (VITE_SECRET_WORD.test(name.slice('VITE_'.length))) return { value: name };
      }
      return null;
    },
  },
];

export function scanText(text: string, file: string): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.length > 20000) return; // minified or data blob, not source text
    for (const rule of SECRET_RULES) {
      if (rule.test(line)) {
        findings.push({ file, line: i + 1, rule: rule.id, description: rule.description });
      }
    }
  });
  return findings;
}

/** Whole-file rule: a real `.env*` file must never be tracked or about to be committed. */
export function envFileFinding(relPath: string): Finding | null {
  const base = path.posix.basename(relPath.split(path.sep).join('/'));
  if (base.startsWith('.env') && base !== '.env.example') {
    return {
      file: relPath,
      line: 0,
      rule: 'env-file',
      description:
        'Environment file in the repository. Only a placeholder .env.example may be tracked',
    };
  }
  return null;
}

/** Paths never scanned: generated, vendored, or text that only documents the patterns. */
const SKIP_PREFIXES = ['node_modules/', 'dist/', '.git/', '.agents/'];
const SKIP_FILES = new Set([
  'package-lock.json',
  // The scanner's own rule definitions and synthetic test fixtures necessarily contain key names
  // such as VITE_ and smtp_pass. They hold no values: fixtures assemble synthetic credentials at
  // run time. Do not add other files here. Planted-secret tests elsewhere should build values at
  // run time as well.
  'scripts/lib/secrets.ts',
  'scripts/lib/secrets.test.ts',
]);
const BINARY_EXT =
  /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|eot|pdf|zip|gz|tar|wasm|mp[34]|webm)$/i;
const MAX_BYTES = 1_000_000;

function shouldSkip(rel: string): boolean {
  return (
    SKIP_FILES.has(rel) || SKIP_PREFIXES.some((p) => rel.startsWith(p)) || BINARY_EXT.test(rel)
  );
}

/**
 * Files to scan: tracked plus untracked-but-not-ignored (so a new file is scanned before it is
 * committed). Falls back to a directory walk outside a Git work tree (used by fixtures).
 */
export function listScanFiles(root: string): string[] {
  let names: string[];
  try {
    const raw = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    names = raw.split('\0').filter(Boolean);
  } catch {
    names = walk(root, root);
  }
  return [...new Set(names)].filter((n) => fs.existsSync(path.join(root, n))).sort();
}

function walk(root: string, dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue;
      out.push(...walk(root, full));
    } else out.push(rel);
  }
  return out;
}

export function scanRepository(root: string): { findings: Finding[]; filesScanned: number } {
  const findings: Finding[] = [];
  let filesScanned = 0;
  for (const rel of listScanFiles(root)) {
    const env = envFileFinding(rel);
    if (env) findings.push(env);
    if (shouldSkip(rel)) continue;
    const full = path.join(root, rel);
    const stat = fs.statSync(full);
    if (!stat.isFile() || stat.size > MAX_BYTES) continue;
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue; // binary
    filesScanned += 1;
    findings.push(...scanText(buf.toString('utf8'), rel));
  }
  return { findings, filesScanned };
}

export function formatFinding(f: Finding): string {
  const where = f.line > 0 ? `${f.file}:${String(f.line)}` : f.file;
  return `${where}  [${f.rule}]  ${f.description}. The value is not shown.`;
}
