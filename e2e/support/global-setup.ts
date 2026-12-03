import { execFileSync } from 'node:child_process';

/**
 * Builds the production app (offline and PWA specs, chunk check) and the e2e variant with the
 * auth double (route guard specs), then checks the chunk separation of the production build.
 */
export default function globalSetup(): void {
  // Cloud mode is always on, so a production build needs a Supabase configuration to start the app.
  // These are placeholders unless the caller sets real values; no request is made to them in tests.
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL ?? 'https://example.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY:
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_e2e_placeholder',
  };
  execFileSync('npm', ['run', 'build'], { stdio: 'inherit', env });
  execFileSync('npm', ['run', 'check:chunks'], { stdio: 'inherit' });
  execFileSync('npm', ['run', 'check:csp'], { stdio: 'inherit' });
  execFileSync('npm', ['run', 'build:e2e'], { stdio: 'inherit' });
}
