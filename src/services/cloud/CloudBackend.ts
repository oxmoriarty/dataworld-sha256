/**
 * What the app needs from a cloud backend for one signed-in user: the repository set and the
 * file services. `adapters/cloud/cloudBackend.ts` builds it from a Supabase client; tests build it
 * from the in-repo fakes. The app receives a `CloudBackend` only when cloud worlds are switched
 * on (`docs/cloud-mode.md`).
 */
import type { RepositorySet } from '../repositories';
import type { CloudServices } from './CloudServices';

export interface CloudSession {
  readonly repositories: RepositorySet;
  readonly services: CloudServices;
}

export interface CloudBackend {
  /** Bound to this user: every path and row it reads must carry this id. */
  forUser(userId: string): CloudSession;
}
