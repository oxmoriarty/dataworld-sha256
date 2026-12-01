import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { selectPublicShell, type ChunkInfo } from './scripts/lib/shell-manifest.ts';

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
          css: [...(meta?.importedCss ?? [])],
        });
      }
      selected = new Set(selectPublicShell(chunks));
    },
  };
  return { plugin, files: () => selected };
}

const shell = publicShellSelection();

export default defineConfig({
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
});
