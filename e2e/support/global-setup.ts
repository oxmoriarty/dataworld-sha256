import { execFileSync } from 'node:child_process';

/**
 * Builds the production app (offline and PWA specs, chunk check) and the e2e variant with the
 * auth double (route guard specs), then checks the chunk separation of the production build.
 */
export default function globalSetup(): void {
  execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
  execFileSync('npm', ['run', 'check:chunks'], { stdio: 'inherit' });
  execFileSync('npm', ['run', 'build:e2e'], { stdio: 'inherit' });
}
