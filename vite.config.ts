import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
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

const shell = publicShellSelection();

export default defineConfig(({ mode }) => {
  if (mode === 'e2e') {
    return {
      plugins: [react(), tailwindcss(), e2eEntry()],
      build: { sourcemap: false, outDir: 'dist-e2e' },
    };
  }
  return productionConfig();
});

function productionConfig(): UserConfig {
  return {
    plugins: [
      react(),
      tailwindcss(),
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
    build: { sourcemap: false },
  };
}
