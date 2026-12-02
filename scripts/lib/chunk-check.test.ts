import { describe, expect, it } from 'vitest';
import { checkChunks } from './chunk-check.ts';
import type { ChunkInfo } from './shell-manifest.ts';

function chunk(fileName: string, extra: Partial<ChunkInfo> = {}): ChunkInfo {
  return {
    fileName,
    isEntry: false,
    isDynamicEntry: false,
    facadeModuleId: null,
    moduleIds: [],
    imports: [],
    dynamicImports: [],
    css: [],
    ...extra,
  };
}

function good(): ChunkInfo[] {
  return [
    chunk('assets/index.js', {
      isEntry: true,
      moduleIds: ['/r/src/main.tsx', '/r/src/app/AuthGate.tsx'],
      imports: ['assets/shared.js'],
      dynamicImports: ['assets/Dashboard.js', 'assets/Login.js'],
    }),
    chunk('assets/shared.js', { moduleIds: ['/r/src/app/shell/ViewStub.tsx'] }),
    chunk('assets/Login.js', {
      isDynamicEntry: true,
      moduleIds: ['/r/src/app/public/Login.tsx'],
      imports: ['assets/index.js'],
    }),
    chunk('assets/Dashboard.js', {
      isDynamicEntry: true,
      moduleIds: ['/r/src/app/protected/Dashboard.tsx'],
      imports: ['assets/index.js', 'assets/shared.js'],
    }),
  ];
}

/** Returns a copy of `chunks` where the chunk called `name` has `extra` merged in. */
function patch(
  chunks: readonly ChunkInfo[],
  name: string,
  change: (c: ChunkInfo) => Partial<ChunkInfo>,
): ChunkInfo[] {
  return chunks.map((c) => (c.fileName === name ? { ...c, ...change(c) } : c));
}

describe('checkChunks', () => {
  it('passes when protected chunks are only dynamic and the gate is in the entry', () => {
    const result = checkChunks(good());
    expect(result.problems).toEqual([]);
    expect(result.protectedChunks).toEqual(['assets/Dashboard.js']);
    expect(result.entryClosure).toContain('assets/index.js');
  });

  it('fails when the entry statically imports a protected chunk', () => {
    const chunks = patch(good(), 'assets/index.js', () => ({
      imports: ['assets/shared.js', 'assets/Dashboard.js'],
    }));
    const { problems } = checkChunks(chunks);
    expect(problems.join('\n')).toContain('Entry closure chunk assets/Dashboard.js');
    expect(problems.join('\n')).toContain('imports protected chunk assets/Dashboard.js statically');
  });

  it('fails when a protected module is bundled into the entry chunk', () => {
    const chunks = patch(good(), 'assets/index.js', (c) => ({
      moduleIds: [...c.moduleIds, '/r/src/app/protected/Explorer.tsx'],
    }));
    expect(checkChunks(chunks).problems.join('\n')).toContain(
      'Entry closure chunk assets/index.js',
    );
  });

  it('fails when a public page chunk imports a protected chunk', () => {
    const chunks = patch(good(), 'assets/Login.js', () => ({
      imports: ['assets/index.js', 'assets/Dashboard.js'],
    }));
    expect(checkChunks(chunks).problems.join('\n')).toContain(
      'Chunk assets/Login.js imports protected chunk assets/Dashboard.js statically',
    );
  });

  it('fails when test code reaches the entry closure', () => {
    const chunks = patch(good(), 'assets/shared.js', () => ({
      moduleIds: ['/r/src/testing/auth/FakeAuthService.ts'],
    }));
    expect(checkChunks(chunks).problems.join('\n')).toContain('/src/testing/');
  });

  it('fails when the gate is missing from the entry closure', () => {
    const chunks = patch(good(), 'assets/index.js', () => ({ moduleIds: ['/r/src/main.tsx'] }));
    expect(checkChunks(chunks).problems.join('\n')).toContain('AuthGate.tsx is not in the entry');
  });

  it('fails when a protected chunk is not loaded dynamically from the entry', () => {
    const chunks = patch(good(), 'assets/index.js', () => ({
      dynamicImports: ['assets/Login.js'],
    }));
    expect(checkChunks(chunks).problems.join('\n')).toContain('not loaded by a dynamic import');
  });

  it('fails on an empty graph instead of passing vacuously', () => {
    expect(checkChunks([]).problems.length).toBeGreaterThan(0);
    const noProtected = good().filter((c) => c.fileName !== 'assets/Dashboard.js');
    expect(checkChunks(noProtected).problems.join('\n')).toContain('vacuously');
  });
});
