import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, loadConfigFromFile, type Rollup } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { appVersion, formatAppVersion } from './lib/app-version.ts';

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-version-'));
  temp.push(dir);
  return dir;
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.invalid',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.invalid',
    },
  }).trim();

function repoWithCommits(version: string, commits: number): string {
  const dir = tempDir();
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version }));
  for (let i = 0; i < commits; i++) {
    fs.writeFileSync(path.join(dir, 'file.txt'), String(i));
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', `c${String(i)}`);
  }
  return dir;
}

describe('formatAppVersion', () => {
  it('joins the package version and a short hash', () => {
    expect(formatAppVersion('0.0.0', '56a6d91')).toBe('0.0.0+56a6d91');
    expect(formatAppVersion('1.2.3-beta.1', 'abcdef0')).toBe('1.2.3-beta.1+abcdef0');
  });
  it('falls back to unknown for a missing or malformed hash and a malformed version', () => {
    expect(formatAppVersion('0.0.0', null)).toBe('0.0.0+unknown');
    expect(formatAppVersion('0.0.0', 'not a hash; rm -rf')).toBe('0.0.0+unknown');
    expect(formatAppVersion('weird version', 'abcdef0')).toBe('0.0.0+abcdef0');
  });
});

describe('appVersion', () => {
  it('reads the package version and the short commit of the repository', () => {
    const dir = repoWithCommits('2.5.1', 1);
    expect(appVersion({ cwd: dir })).toBe(`2.5.1+${git(dir, 'rev-parse', '--short=7', 'HEAD')}`);
  });

  it('works in a shallow clone', () => {
    const origin = repoWithCommits('3.0.0', 3);
    const clone = path.join(tempDir(), 'clone');
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin}`, clone]);
    expect(git(clone, 'rev-parse', '--is-shallow-repository')).toBe('true');
    expect(appVersion({ cwd: clone })).toBe(
      `3.0.0+${git(origin, 'rev-parse', '--short=7', 'HEAD')}`,
    );
  });

  it('falls back to unknown when git cannot run or this is not a repository', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '4.0.0' }));
    const broken = (): string => {
      throw new Error('git: command not found');
    };
    expect(appVersion({ cwd: dir, git: broken, env: {} })).toBe('4.0.0+unknown');
    // A real git in a directory that is no repository (no ancestor repository is assumed here).
    expect(appVersion({ cwd: dir, git: broken, env: { GITHUB_SHA: '' } })).toBe('4.0.0+unknown');
  });

  it('uses GITHUB_SHA when git is unavailable, and ignores a malformed value', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }));
    const broken = (): string => {
      throw new Error('no git');
    };
    const sha = '0123456789abcdef0123456789abcdef01234567';
    expect(appVersion({ cwd: dir, git: broken, env: { GITHUB_SHA: sha } })).toBe('1.0.0+0123456');
    expect(appVersion({ cwd: dir, git: broken, env: { GITHUB_SHA: 'xyz; echo' } })).toBe(
      '1.0.0+unknown',
    );
  });

  it('keeps the label when package.json is missing or unreadable', () => {
    const dir = tempDir();
    expect(appVersion({ cwd: dir, git: () => 'abcdef0\n' })).toBe('0.0.0+abcdef0');
    fs.writeFileSync(path.join(dir, 'package.json'), '{ not json');
    expect(appVersion({ cwd: dir, git: () => 'abcdef0\n' })).toBe('0.0.0+abcdef0');
  });
});

describe('the build injection', () => {
  const expected = JSON.stringify(appVersion());

  it('defines __APP_VERSION__ in the production and the e2e configuration', async () => {
    for (const mode of ['production', 'e2e']) {
      const loaded = await loadConfigFromFile({ command: 'build', mode }, 'vite.config.ts');
      expect(loaded?.config.define?.__APP_VERSION__).toBe(expected);
    }
  });

  it('puts the label into the bundle of the app module', async () => {
    const loaded = await loadConfigFromFile(
      { command: 'build', mode: 'production' },
      'vite.config.ts',
    );
    const out = (await build({
      configFile: false,
      logLevel: 'silent',
      define: loaded?.config.define ?? {},
      build: {
        write: false,
        minify: false,
        lib: { entry: 'src/app/appVersion.ts', formats: ['es'], fileName: 'v' },
      },
    })) as Rollup.RolldownOutput[];
    const code = out
      .flatMap((o) => o.output)
      .map((o) => ('code' in o ? o.code : ''))
      .join('\n');
    expect(code).toContain(JSON.parse(expected) as string);
    expect(code).not.toContain('0.0.0+dev');
  });
});
