/**
 * The build label, `<package version>+<short git commit>` (design 16.8), injected by Vite at build
 * time as `__APP_VERSION__`. It is a label shown and written into backups, not a security check.
 * Outside a Vite build (unit tests) the label is `0.0.0+dev`.
 */
declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0+dev';
