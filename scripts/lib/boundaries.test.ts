import { afterEach, describe, expect, it } from 'vitest';

function fail(): never {
  throw new Error('expected a violation');
}

import { checkBoundaries, formatViolation, type BoundaryViolation } from './boundaries.ts';
import { cleanupFixtures, makeFixture } from './testing-utils.ts';

afterEach(cleanupFixtures);

const TSCONFIG = JSON.stringify({
  compilerOptions: {
    target: 'ES2022',
    lib: ['ES2023', 'DOM'],
    module: 'ESNext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    strict: true,
    baseUrl: '.',
    paths: { '@/*': ['src/*'] },
  },
  include: ['src'],
});

const HTML = '<html><body><script type="module" src="/src/main.tsx"></script></body></html>';

/** A clean baseline that satisfies every rule. Each test overrides or adds files. */
function baseline(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'tsconfig.json': TSCONFIG,
    'index.html': HTML,
    'src/main.tsx': "import { App } from './App';\nexport const m = App;\n",
    'src/App.tsx': 'export const App = 1;\n',
    'src/core/model/entity.ts': 'export interface Entity { id: string }\n',
    'src/app/public/Landing.tsx': 'export const Landing = 1;\n',
    'src/app/protected/Verify.tsx': 'export const Verify = 1;\n',
    ...extra,
  };
}

function rules(v: BoundaryViolation[]): string[] {
  return v.map((x) => x.rule);
}

describe('boundary checks on a clean fixture', () => {
  it('reports nothing', () => {
    expect(checkBoundaries(makeFixture(baseline()))).toEqual([]);
  });
});

describe('src/core purity', () => {
  it.each([
    ['react', "import { useState } from 'react';"],
    ['react', "import 'react/jsx-runtime';"],
    ['@xyflow/react', "import { ReactFlow } from '@xyflow/react';"],
    ['viem', "import { createPublicClient } from 'viem';"],
    ['viem', "import { base } from 'viem/chains';"],
    ['@supabase/supabase-js', "import { createClient } from '@supabase/supabase-js';"],
    ['idb', "import { openDB } from 'idb';"],
    ['papaparse', "import Papa from 'papaparse';"],
    ['react', "export { useState } from 'react';"],
    ['react', "export * from 'react';"],
    ['react', "const lazy = () => import('react');"],
    ['react', "import type { FC } from 'react';"],
    ['node:https', "import https from 'node:https';"],
  ])('rejects a forbidden import of %s (%s)', (pkg, statement) => {
    const root = makeFixture(
      baseline({ 'src/core/graph/bad.ts': `${statement}\nexport const x = 1;\n` }),
    );
    const v = checkBoundaries(root);
    expect(v).toHaveLength(1);
    expect(v[0]?.file).toBe('src/core/graph/bad.ts');
    expect(v[0]?.line).toBe(1);
    expect(v[0]?.dependency).toBe(pkg);
    expect(formatViolation(v[0] ?? fail())).toContain('src/core/graph/bad.ts:1');
  });

  it('rejects a forbidden package reached through a relative import chain', () => {
    const root = makeFixture(
      baseline({
        'src/core/graph/a.ts': "import { b } from '../util/b';\nexport const a = b;\n",
        'src/core/util/b.ts': "import { c } from '../../shared/c';\nexport const b = c;\n",
        'src/shared/c.ts':
          "import { createClient } from '@supabase/supabase-js';\nexport const c = createClient;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['core-forbidden-import']);
    expect(v[0]?.file).toBe('src/shared/c.ts');
    expect(v[0]?.message).toContain('src/core/util/b.ts -> src/shared/c.ts');
  });

  it('follows tsconfig path aliases', () => {
    const root = makeFixture(
      baseline({
        'src/core/graph/a.ts': "import { c } from '@/shared/c';\nexport const a = c;\n",
        'src/shared/c.ts': "import { openDB } from 'idb';\nexport const c = openDB;\n",
      }),
    );
    expect(checkBoundaries(root).map((x) => x.dependency)).toEqual(['idb']);
  });

  it('follows re-exports through a barrel file', () => {
    const root = makeFixture(
      baseline({
        'src/core/graph/a.ts': "import { thing } from '../barrel';\nexport const a = thing;\n",
        'src/core/barrel.ts': "export { thing } from '../adapters/csv/thing';\n",
        'src/adapters/csv/thing.ts': "import Papa from 'papaparse';\nexport const thing = Papa;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(v.map((x) => x.dependency)).toEqual(['papaparse']);
  });

  it('rejects a JSX file inside core', () => {
    const root = makeFixture(baseline({ 'src/core/ui.tsx': 'export const X = () => <div />;\n' }));
    expect(rules(checkBoundaries(root))).toContain('core-forbidden-import');
  });

  it.each([
    ['document', 'export const t = document.title;', 'core-dom-global'],
    ['window', 'export const w = window.innerWidth;', 'core-dom-global'],
    ['localStorage', "export const s = localStorage.getItem('k');", 'core-dom-global'],
    ['globalThis.document', 'export const d = globalThis.document;', 'core-dom-global'],
    [
      'HTMLElement',
      'export const e = (x: unknown) => x instanceof HTMLElement;',
      'core-dom-global',
    ],
    ['fetch', "export const f = () => fetch('/x');", 'core-network-global'],
    ['XMLHttpRequest', 'export const x = new XMLHttpRequest();', 'core-network-global'],
    ['WebSocket', "export const s = new WebSocket('wss://x');", 'core-network-global'],
    ['globalThis.fetch', "export const f = () => globalThis.fetch('/x');", 'core-network-global'],
  ])('rejects the global %s', (name, source, rule) => {
    const root = makeFixture(baseline({ 'src/core/graph/g.ts': `${source}\n` }));
    const v = checkBoundaries(root);
    expect(v).toHaveLength(1);
    expect(v[0]?.rule).toBe(rule);
    expect(v[0]?.dependency).toBe(name);
  });

  it('rejects a global used by a module that core reaches', () => {
    const root = makeFixture(
      baseline({
        'src/core/a.ts': "import { h } from '../helpers/h';\nexport const a = h;\n",
        'src/helpers/h.ts': "export const h = () => fetch('/x');\n",
      }),
    );
    expect(checkBoundaries(root).map((x) => x.file)).toEqual(['src/helpers/h.ts']);
  });

  it('does not flag locally declared names, properties or strings', () => {
    const root = makeFixture(
      baseline({
        'src/core/ok.ts': [
          'export interface Doc { document: string; fetch: number }',
          'export function f(window: number, location: string) { return window + location.length; }',
          'export const history = [1, 2];',
          "export const label = 'window fetch document';",
          'export const o = { fetch: 1, document: 2 };',
          'export const n = o.fetch + o.document;',
          '',
        ].join('\n'),
      }),
    );
    expect(checkBoundaries(root)).toEqual([]);
  });

  it('fails loudly on an import that cannot be resolved', () => {
    const root = makeFixture(
      baseline({ 'src/core/a.ts': "import { x } from './missing';\nexport const a = x;\n" }),
    );
    expect(rules(checkBoundaries(root))).toEqual(['unresolved-import']);
  });

  it('fails loudly on a computed dynamic import', () => {
    const root = makeFixture(
      baseline({ 'src/core/a.ts': 'export const a = (n: string) => import(n);\n' }),
    );
    expect(rules(checkBoundaries(root))).toEqual(['unresolved-import']);
  });
});

describe('app/public must not import app/protected', () => {
  it('rejects a direct static import', () => {
    const root = makeFixture(
      baseline({
        'src/app/public/Login.tsx':
          "import { Verify } from '../protected/Verify';\nexport const L = Verify;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['public-imports-protected']);
    expect(v[0]?.file).toBe('src/app/public/Login.tsx');
    expect(v[0]?.dependency).toBe('src/app/protected/Verify.tsx');
  });

  it('rejects a dynamic import and an alias import from a public file', () => {
    const root = makeFixture(
      baseline({
        'src/app/public/A.tsx': "export const a = () => import('../protected/Verify');\n",
        'src/app/public/B.tsx':
          "import { Verify } from '@/app/protected/Verify';\nexport const b = Verify;\n",
      }),
    );
    expect(checkBoundaries(root).map((x) => x.file)).toEqual([
      'src/app/public/A.tsx',
      'src/app/public/B.tsx',
    ]);
  });

  it('rejects a transitive static path public -> shared -> protected', () => {
    const root = makeFixture(
      baseline({
        'src/app/public/Login.tsx': "import { s } from '../shared';\nexport const L = s;\n",
        'src/app/shared.ts': "export { Verify as s } from './protected/Verify';\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['public-imports-protected']);
    expect(v[0]?.message).toContain(
      'src/app/public/Login.tsx -> src/app/shared.ts -> src/app/protected/Verify.tsx',
    );
  });

  it('allows a shared route table that lazy-loads protected views', () => {
    const root = makeFixture(
      baseline({
        'src/app/public/Login.tsx':
          "import { routes } from '../routes';\nexport const L = routes;\n",
        'src/app/routes.ts': "export const routes = () => import('./protected/Verify');\n",
      }),
    );
    expect(checkBoundaries(root)).toEqual([]);
  });
});

describe('standalone verifier must not import cloud repositories', () => {
  const cloud = { 'src/adapters/cloud/worldRepository.ts': 'export const repo = 1;\n' };

  it('rejects a direct import', () => {
    const root = makeFixture(
      baseline({
        ...cloud,
        'src/app/protected/Verify.tsx':
          "import { repo } from '../../adapters/cloud/worldRepository';\nexport const V = repo;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['verifier-imports-cloud']);
    expect(v[0]?.dependency).toBe('src/adapters/cloud/worldRepository.ts');
  });

  it('rejects a transitive import via a service module and via an alias', () => {
    const root = makeFixture(
      baseline({
        ...cloud,
        'src/services/verifier/verify.ts':
          "import { r } from '@/services/worldService';\nexport const v = r;\n",
        'src/services/worldService.ts':
          "export { repo as r } from '@/adapters/cloud/worldRepository';\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['verifier-imports-cloud']);
    expect(v[0]?.message).toContain(
      'src/services/verifier/verify.ts -> src/services/worldService.ts -> src/adapters/cloud/worldRepository.ts',
    );
  });

  it('rejects direct use of the Supabase client', () => {
    const root = makeFixture(
      baseline({
        'src/app/protected/Verify.tsx':
          "import { createClient } from '@supabase/supabase-js';\nexport const V = createClient;\n",
      }),
    );
    expect(rules(checkBoundaries(root))).toEqual(['verifier-imports-cloud']);
  });

  it('allows cloud code that the verifier does not reach', () => {
    expect(checkBoundaries(makeFixture(baseline(cloud)))).toEqual([]);
  });
});

describe('wallet and authentication modules are independent (R-9.5)', () => {
  const auth = { 'src/services/auth/AuthService.ts': 'export const auth = 1;\n' };
  const wallet = { 'src/adapters/chain/walletSession.ts': 'export const wallet = 1;\n' };

  it('rejects a wallet module importing auth', () => {
    const root = makeFixture(
      baseline({
        ...auth,
        'src/adapters/chain/walletSession.ts':
          "import { auth } from '../../services/auth/AuthService';\nexport const w = auth;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['wallet-auth-independence']);
    expect(v[0]?.dependency).toBe('src/services/auth/AuthService.ts');
  });

  it('rejects the wallet store importing auth', () => {
    const root = makeFixture(
      baseline({
        ...auth,
        'src/state/wallet.ts':
          "import { auth } from '../services/auth/AuthService';\nexport const w = auth;\n",
      }),
    );
    expect(rules(checkBoundaries(root))).toEqual(['wallet-auth-independence']);
  });

  it('rejects an auth module importing the wallet', () => {
    const root = makeFixture(
      baseline({
        ...wallet,
        'src/app/auth/appSession.ts':
          "import { wallet } from '../../adapters/chain/walletSession';\nexport const a = wallet;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['wallet-auth-independence']);
    expect(v[0]?.file).toBe('src/app/auth/appSession.ts');
  });

  it('allows both sides to exist without importing each other', () => {
    expect(checkBoundaries(makeFixture(baseline({ ...auth, ...wallet })))).toEqual([]);
  });
});

describe('src/testing must not be reachable from the production entry', () => {
  const testing = { 'src/testing/authDouble.ts': 'export const double = 1;\n' };

  it('rejects a direct import from the entry file', () => {
    const root = makeFixture(
      baseline({
        ...testing,
        'src/main.tsx':
          "import { double } from './testing/authDouble';\nexport const m = double;\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['testing-reachable-from-entry']);
    expect(v[0]?.dependency).toBe('src/testing/authDouble.ts');
  });

  it('rejects a lazy, transitive path through an alias', () => {
    const root = makeFixture(
      baseline({
        ...testing,
        'src/App.tsx': "export const App = () => import('@/features/x');\n",
        'src/features/x.ts': "export { double } from '@/testing/authDouble';\n",
      }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['testing-reachable-from-entry']);
    expect(v[0]?.message).toContain(
      'src/main.tsx -> src/App.tsx -> src/features/x.ts -> src/testing/authDouble.ts',
    );
  });

  it('rejects test files reachable from the entry', () => {
    const root = makeFixture(
      baseline({
        'src/App.tsx': "import './App.test';\nexport const App = 1;\n",
        'src/App.test.ts': 'export {};\n',
      }),
    );
    expect(rules(checkBoundaries(root))).toEqual(['testing-reachable-from-entry']);
  });

  it('allows tests that import testing code without being reachable from the entry', () => {
    const root = makeFixture(
      baseline({
        ...testing,
        'src/features/x.test.ts':
          "import { double } from '../testing/authDouble';\nexport const t = double;\n",
      }),
    );
    expect(checkBoundaries(root)).toEqual([]);
  });

  it('fails when the production entry cannot be determined', () => {
    const root = makeFixture(baseline({ 'index.html': '<html><body></body></html>' }));
    expect(rules(checkBoundaries(root))).toEqual(['testing-reachable-from-entry']);
  });
});

describe('IndexedDB is reachable only through the guarded opener', () => {
  const guarded = 'src/adapters/storage/guardedIndexedDb.ts';

  it('allows indexedDB inside the guarded module', () => {
    const root = makeFixture(
      baseline({ [guarded]: 'export const open = () => indexedDB.open("x");\n' }),
    );
    expect(checkBoundaries(root)).toEqual([]);
  });

  it('allows the idb package under src/adapters/local', () => {
    const root = makeFixture(
      baseline({
        'src/adapters/local/db.ts': "import { wrap } from 'idb';\nexport const w = wrap;\n",
      }),
    );
    expect(checkBoundaries(root)).toEqual([]);
  });

  it('allows type-only idb imports under src/adapters/local', () => {
    const root = makeFixture(
      baseline({
        'src/adapters/local/db.ts':
          "import type { IDBPDatabase } from 'idb';\nimport { wrap, type DBSchema } from 'idb';\nexport const w = wrap;\nexport type D = IDBPDatabase | DBSchema;\n",
      }),
    );
    expect(checkBoundaries(root)).toEqual([]);
  });

  it.each([
    ['openDB', "import { openDB } from 'idb';\nexport const o = openDB;\n"],
    ['deleteDB', "import { deleteDB } from 'idb';\nexport const o = deleteDB;\n"],
    ['unwrap', "import { unwrap, wrap } from 'idb';\nexport const o = [unwrap, wrap];\n"],
    ['a namespace import', "import * as idb from 'idb';\nexport const o = idb;\n"],
    ['a renamed openDB', "import { openDB as open } from 'idb';\nexport const o = open;\n"],
    ['a re-export', "export { openDB } from 'idb';\n"],
    ['a dynamic import', "export const o = () => import('idb');\n"],
  ])('rejects %s from idb under src/adapters/local', (_name, source) => {
    const root = makeFixture(baseline({ 'src/adapters/local/db.ts': source }));
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['indexeddb-direct-use']);
    expect(v[0]?.dependency).toBe('idb');
  });

  it('still rejects raw indexedDB under src/adapters/local', () => {
    const root = makeFixture(
      baseline({ 'src/adapters/local/db.ts': 'export const o = () => indexedDB.open("x");\n' }),
    );
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['indexeddb-direct-use']);
    expect(v[0]?.dependency).toBe('indexedDB');
  });

  it.each([
    ['the app UI', 'src/app/protected/Repo.tsx'],
    ['the services layer', 'src/services/repo.ts'],
    ['a sibling adapter directory', 'src/adapters/local-extra/db.ts'],
  ])('rejects the idb package in %s', (_name, file) => {
    const root = makeFixture(
      baseline({ [file]: "import { openDB } from 'idb';\nexport const o = openDB;\n" }),
    );
    expect(checkBoundaries(root).map((x) => x.rule)).toContain('indexeddb-direct-use');
  });

  it.each([
    ['a bare global', 'export const o = () => indexedDB.open("x");\n'],
    ['window.indexedDB', 'export const o = () => window.indexedDB.open("x");\n'],
    ['globalThis.indexedDB', 'export const o = () => globalThis.indexedDB;\n'],
    ['the idb package', "import { openDB } from 'idb';\nexport const o = openDB;\n"],
  ])('rejects %s outside the guarded module', (_name, source) => {
    const root = makeFixture(baseline({ 'src/state/repo.ts': source }));
    const v = checkBoundaries(root);
    expect(rules(v)).toEqual(['indexeddb-direct-use']);
    expect(v[0]?.file).toBe('src/state/repo.ts');
  });
});
