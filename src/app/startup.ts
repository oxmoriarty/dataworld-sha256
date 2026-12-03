import type { AuthService } from '../services/auth';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import type { AppSession } from './auth/appSession';
import type { AppCloudStartup, CloudUnavailableReason } from './auth/createAppCloud';
import { createUnavailableAuthService } from './auth/unavailableAuthService';

export const LOADING_TEXT = 'Loading Data World…';

export interface StartupDeps {
  readonly root: HTMLElement;
  readonly loadCloud: () => Promise<AppCloudStartup>;
  readonly createSession: (auth?: AuthService) => AppSession;
  readonly mount: (
    session: AppSession,
    cloud: CloudBackend | null,
    cloudUnavailable?: CloudUnavailableReason,
  ) => void;
}

/** A plain-DOM placeholder, so a slow network shows something before React and the cloud chunk arrive. */
export function showLoadingPlaceholder(root: HTMLElement): void {
  const placeholder = root.ownerDocument.createElement('p');
  placeholder.setAttribute('role', 'status');
  placeholder.textContent = LOADING_TEXT;
  placeholder.style.cssText = 'padding:1rem;font-family:system-ui,sans-serif';
  root.replaceChildren(placeholder);
}

/**
 * Starts the page: shows the placeholder, waits for the cloud backend, then mounts the app. When
 * the backend is unavailable the app mounts with a service that cannot sign anyone in and a visible
 * notice. It never runs a signed-in session without the cloud, so worlds can not end up on the
 * device or in memory by accident (design 16, item 1).
 */
export async function startApp(deps: StartupDeps): Promise<void> {
  showLoadingPlaceholder(deps.root);
  const startup = await deps.loadCloud();
  if (startup.kind === 'ready') {
    deps.mount(deps.createSession(), startup.cloud);
    return;
  }
  deps.mount(deps.createSession(createUnavailableAuthService()), null, startup.reason);
}
