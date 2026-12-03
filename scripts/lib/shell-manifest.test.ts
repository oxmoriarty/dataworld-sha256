import { describe, expect, it } from 'vitest';
import { selectPublicShell, type ChunkInfo } from './shell-manifest.ts';

const chunk = (over: Partial<ChunkInfo> & { fileName: string }): ChunkInfo => ({
  isEntry: false,
  isDynamicEntry: false,
  facadeModuleId: null,
  moduleIds: [],
  imports: [],
  css: [],
  ...over,
});

const entry = chunk({
  fileName: 'assets/index-a.js',
  isEntry: true,
  css: ['assets/index-a.css'],
  imports: ['assets/shared-a.js'],
  moduleIds: ['/r/src/main.tsx'],
});
const shared = chunk({ fileName: 'assets/shared-a.js', moduleIds: ['/r/src/app/router/x.ts'] });
const landing = chunk({
  fileName: 'assets/Landing-a.js',
  isDynamicEntry: true,
  facadeModuleId: '/r/src/app/public/Landing.tsx',
  imports: ['assets/index-a.js'],
});
const dashboard = chunk({
  fileName: 'assets/Dashboard-a.js',
  isDynamicEntry: true,
  facadeModuleId: '/r/src/app/protected/Dashboard.tsx',
  moduleIds: ['/r/src/app/protected/Dashboard.tsx'],
  imports: ['assets/index-a.js', 'assets/ViewStub-a.js'],
});
const viewStub = chunk({ fileName: 'assets/ViewStub-a.js', moduleIds: ['/r/src/app/shell/V.tsx'] });

describe('selectPublicShell', () => {
  it('includes html, entry, its css and static imports, and public pages', () => {
    expect(selectPublicShell([entry, shared, landing, dashboard, viewStub])).toEqual([
      'assets/Landing-a.js',
      'assets/index-a.css',
      'assets/index-a.js',
      'assets/shared-a.js',
      'index.html',
    ]);
  });

  it('includes the cloud backend builder chunk and what it imports statically', () => {
    const cloud = chunk({
      fileName: 'assets/buildAppCloud-a.js',
      isDynamicEntry: true,
      facadeModuleId: '/r/src/app/auth/buildAppCloud.ts',
      moduleIds: ['/r/src/app/auth/buildAppCloud.ts'],
      imports: ['assets/index-a.js', 'assets/chain-lib-a.js'],
    });
    const lib = chunk({
      fileName: 'assets/chain-lib-a.js',
      moduleIds: ['/r/node_modules/viem/x.js'],
    });
    const shell = selectPublicShell([entry, shared, cloud, lib, dashboard]);
    expect(shell).toContain('assets/buildAppCloud-a.js');
    expect(shell).toContain('assets/chain-lib-a.js');
  });

  it('excludes lazy protected chunks and chunks only they import', () => {
    const shell = selectPublicShell([entry, shared, landing, dashboard, viewStub]);
    expect(shell).not.toContain('assets/Dashboard-a.js');
    expect(shell).not.toContain('assets/ViewStub-a.js');
  });

  it('fails when a protected module is statically reachable from the entry', () => {
    const leaky = { ...entry, imports: ['assets/Dashboard-a.js'] };
    expect(() => selectPublicShell([leaky, dashboard])).toThrow(/protected module/);
  });

  it('fails when a testing module lands in a shell chunk', () => {
    const leaky = { ...shared, moduleIds: ['/r/src/testing/fake.ts'] };
    expect(() => selectPublicShell([entry, leaky])).toThrow(/protected module/);
  });
});
