/**
 * Public-shell selection for the service worker precache (design 5.7, R-16.1 AC1).
 *
 * The shell is the HTML entry, the entry chunk and everything it imports statically, plus the
 * chunks of the public pages (`src/app/public/**`) and what those import statically. Lazy
 * protected chunks, and any other emitted file, are left out. The build fails if a protected
 * module would end up in the shell.
 */

export interface ChunkInfo {
  fileName: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  facadeModuleId: string | null;
  moduleIds: readonly string[];
  imports: readonly string[];
  /** Chunks loaded with `import()`. Optional because only the chunk check needs it. */
  dynamicImports?: readonly string[];
  /** CSS files that belong to this chunk. */
  css: readonly string[];
}

export interface ShellConfig {
  /** Path fragments (posix) of modules whose chunks form the public pages. */
  publicFragment: string;
  /** Path fragments (posix) that must never be in the shell. */
  protectedFragments: readonly string[];
  /** Emitted files other than chunks that belong to the shell. */
  extraFiles: readonly string[];
}

export const DEFAULT_SHELL_CONFIG: ShellConfig = {
  publicFragment: '/src/app/public/',
  protectedFragments: ['/src/app/protected/', '/src/testing/', '/samples/'],
  extraFiles: ['index.html'],
};

const toPosix = (p: string): string => p.replaceAll('\\', '/');

export function selectPublicShell(
  chunks: readonly ChunkInfo[],
  config: ShellConfig = DEFAULT_SHELL_CONFIG,
): string[] {
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const shell = new Set<string>();

  const visit = (chunk: ChunkInfo): void => {
    if (shell.has(chunk.fileName)) return;
    shell.add(chunk.fileName);
    for (const css of chunk.css) shell.add(css);
    for (const dep of chunk.imports) {
      const next = byName.get(dep);
      if (next) visit(next);
    }
  };

  for (const chunk of chunks) {
    const facade = toPosix(chunk.facadeModuleId ?? '');
    if (chunk.isEntry || (chunk.isDynamicEntry && facade.includes(config.publicFragment))) {
      visit(chunk);
    }
  }

  for (const name of shell) {
    const chunk = byName.get(name);
    if (!chunk) continue;
    for (const id of chunk.moduleIds) {
      const posix = toPosix(id);
      const hit = config.protectedFragments.find((f) => posix.includes(f));
      if (hit) {
        throw new Error(
          `Public shell chunk ${name} contains a protected module (${posix}). ` +
            'Protected code must stay in lazy chunks that are not precached.',
        );
      }
    }
  }

  return [...config.extraFiles, ...shell].sort();
}
