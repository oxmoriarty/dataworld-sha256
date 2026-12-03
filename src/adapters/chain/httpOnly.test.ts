import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcRoot = path.resolve(import.meta.dirname, '../..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('viem transports (known ws advisory, docs/security-checks.md)', () => {
  it('app code uses the http transport only: no webSocket, ipc, ws or isows reference', () => {
    const offenders = walk(srcRoot)
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f))
      .filter((f) =>
        /\bwebSocket\s*\(|\bipc\s*\(|from\s+'(?:ws|isows)'|viem\/utils\/rpc|WebSocket/.test(
          readFileSync(f, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/^\s*\/\/.*$/gm, ''),
        ),
      )
      .map((f) => path.relative(srcRoot, f));
    expect(offenders).toEqual([]);
  });
});
