import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { appVersion } from './scripts/lib/app-version.ts';
import { CHUNK_GRAPH_FILE } from './scripts/lib/chunk-check.ts';
import { selectPublicShell, type ChunkInfo } from './scripts/lib/shell-manifest.ts';

/** Records the chunk graph outside `dist/` for `npm run check:chunks`. */
function writeChunkGraph(chunks: readonly ChunkInfo[]): void {
  const file = path.resolve(CHUNK_GRAPH_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(chunks, null, 1));
}

/**
 * Records which emitted files belong to the public shell so the service worker precache list
 * can be limited to them (design 5.7). Runs before vite-plugin-pwa builds the worker.
 */
function publicShellSelection(): { plugin: Plugin; files: () => ReadonlySet<string> } {
  let selected = new Set<string>();
  const plugin: Plugin = {
    name: 'dataworld:public-shell',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks: ChunkInfo[] = [];
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        const meta = (item as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata;
        chunks.push({
          fileName: item.fileName,
          isEntry: item.isEntry,
          isDynamicEntry: item.isDynamicEntry,
          facadeModuleId: item.facadeModuleId,
          moduleIds: item.moduleIds,
          imports: item.imports,
          dynamicImports: item.dynamicImports,
          css: [...(meta?.importedCss ?? [])],
        });
      }
      selected = new Set(selectPublicShell(chunks));
      writeChunkGraph(chunks);
    },
  };
  return { plugin, files: () => selected };
}

/**
 * The e2e build (`--mode e2e`, output `dist-e2e/`) swaps the HTML entry script for the one that
 * installs the auth double and the Playwright hook. The production build never does this.
 */
function e2eEntry(): Plugin {
  return {
    name: 'dataworld:e2e-entry',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('/src/main.tsx', '/src/testing/e2e/main.tsx'),
    },
  };
}

/** The only sample files that are published. The README and anything else stay out of the output. */
const SAMPLE_FILES: readonly string[] = ['entities.csv', 'relationships.csv'];
const SAMPLE_DIR = path.resolve('src/data/sample');

/**
 * Publishes `src/data/sample/{entities,relationships}.csv` as plain files at `<base>samples/`
 * (public by design, D5), and serves them in dev. They are fetched on demand by protected code, so
 * no sample content enters a JavaScript chunk, and they are never precached (design 5.7).
 */
function sampleFiles(): Plugin {
  let base = '/';
  return {
    name: 'dataworld:sample-files',
    configResolved(config) {
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0] ?? '';
        const prefix = `${base}samples/`;
        const name = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
        if (!SAMPLE_FILES.includes(name)) {
          next();
          return;
        }
        res.setHeader('content-type', 'text/csv; charset=utf-8');
        res.end(fs.readFileSync(path.join(SAMPLE_DIR, name)));
      });
    },
    generateBundle() {
      for (const name of SAMPLE_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: `samples/${name}`,
          source: fs.readFileSync(path.join(SAMPLE_DIR, name)),
        });
      }
    },
  };
}

/**
 * viem and its dependencies get their own chunk. Without it the bundler puts viem's lazy chunks
 * (`ccip`, `secp256k1`) in a shared position that imports the route chunk statically, which the
 * chunk check (`npm run check:chunks`) rejects because the route chunk is a protected chunk.
 */
const CHAIN_LIBRARY_CHUNK: Exclude<
  NonNullable<NonNullable<UserConfig['build']>['rolldownOptions']>['output'],
  unknown[] | undefined
> = {
  codeSplitting: {
    groups: [
      // Vite's dynamic-import helper is shared with the entry. Keep it out of the library chunk.
      { name: 'vite-helpers', test: /vite[\\/]preload-helper/, priority: 10 },
      {
        name: 'chain-lib',
        test: /node_modules[\\/](?:viem|ox|abitype|isows|@noble|@scure)[\\/]/,
      },
    ],
  },
};

/** Not a real deployment. e2e specs serve canned RPC answers for this address. */
const E2E_REGISTRY_ADDRESS = '0x00000000000000000000000000000000000e2e01';

const shell = publicShellSelection();

export default defineConfig(({ mode }) => {
  if (mode === 'e2e') {
    return {
      plugins: [react(), tailwindcss(), sampleFiles(), e2eEntry()],
      // A dummy registry address, so chain features are configured in browser tests. The RPC URL
      // keeps its default; specs intercept it. The production build never sets either here.
      define: {
        __APP_VERSION__: JSON.stringify(appVersion()),
        'import.meta.env.VITE_REGISTRY_ADDRESS': JSON.stringify(E2E_REGISTRY_ADDRESS),
      },
      build: {
        sourcemap: false,
        outDir: 'dist-e2e',
        rolldownOptions: { output: CHAIN_LIBRARY_CHUNK },
      },
    };
  }
  return productionConfig();
});

function productionConfig(): UserConfig {
  return {
    define: { __APP_VERSION__: JSON.stringify(appVersion()) },
    plugins: [
      react(),
      tailwindcss(),
      sampleFiles(),
      shell.plugin,
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src/sw',
        filename: 'sw.ts',
        registerType: 'prompt',
        injectRegister: false,
        manifest: false,
        devOptions: { enabled: false },
        injectManifest: {
          globPatterns: ['index.html', 'assets/**/*.{js,css}'],
          manifestTransforms: [
            (entries) => ({
              manifest: entries.filter((entry) => shell.files().has(entry.url)),
              warnings: [],
            }),
          ],
        },
      }),
    ],
    build: { sourcemap: false, rolldownOptions: { output: CHAIN_LIBRARY_CHUNK } },
  };
}
