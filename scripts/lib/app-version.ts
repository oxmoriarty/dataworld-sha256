/**
 * The build label of the app (design 16.8): the package version plus `+` and the short git commit,
 * for example `0.0.0+56a6d91`. It is a label for support and backups, not a security check.
 *
 * The commit comes from `git rev-parse --short=7 HEAD`. That works in a shallow clone, because the
 * checked-out commit is always present. When git is missing or the directory is not a repository,
 * `GITHUB_SHA` (set by GitHub Actions) is used, and when neither gives a hash the label ends in
 * `+unknown`. The build never fails because of the label.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HASH = /^[0-9a-f]{7,40}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface AppVersionOptions {
  /** Directory of `package.json` and the repository. Defaults to the current directory. */
  readonly cwd?: string;
  /** Runs `git` with the arguments and returns stdout. Throws when git cannot run. */
  readonly git?: (args: readonly string[], cwd: string) => string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const runGit = (args: readonly string[], cwd: string): string =>
  execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 10_000,
  });

export function formatAppVersion(packageVersion: string, shortHash: string | null): string {
  const base = SEMVER.test(packageVersion) ? packageVersion : '0.0.0';
  return `${base}+${shortHash !== null && HASH.test(shortHash) ? shortHash : 'unknown'}`;
}

function shortCommit(
  options: Required<Omit<AppVersionOptions, 'env'>>,
  env: AppVersionOptions['env'],
) {
  try {
    const out = options.git(['rev-parse', '--short=7', 'HEAD'], options.cwd).trim();
    if (HASH.test(out)) return out;
  } catch {
    // No git, or not a repository: fall through.
  }
  const sha = env?.GITHUB_SHA?.trim().toLowerCase() ?? '';
  return HASH.test(sha) ? sha.slice(0, 7) : null;
}

export function appVersion(options: AppVersionOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  let packageVersion = '0.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    if (typeof pkg.version === 'string') packageVersion = pkg.version;
  } catch {
    // Keep the default.
  }
  const hash = shortCommit({ cwd, git: options.git ?? runGit }, options.env ?? process.env);
  return formatAppVersion(packageVersion, hash);
}
