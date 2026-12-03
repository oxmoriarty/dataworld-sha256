/**
 * What the app needs from a cloud backend for one signed-in user: the repository set and the
 * file services. `adapters/cloud/cloudBackend.ts` builds it from a Supabase client; tests build it
 * from the in-repo fakes. Every real build gives the app a `CloudBackend`
 * (`docs/cloud-mode.md`).
 */
import type { CapacityKind } from '../capacity/capacityMessage';
import type { RepositorySet } from '../repositories';
import type { CloudPush } from '../sync/ports';
import type { CloudServices } from './CloudServices';

export interface CloudSession {
  readonly repositories: RepositorySet;
  readonly services: CloudServices;
  /** What the outbox runner pushes through (design 5.2). The same user, the same client. */
  readonly push: CloudPush;
}

/** The part of an error classification the app reads (the adapter's classification fits it). */
export interface CloudFailureReport {
  readonly class: string;
  /** Set when `class` is `capacity`: out of space, or another restriction. */
  readonly capacityKind?: CapacityKind;
}

export interface CloudSessionOptions {
  /** Sees the classification of every failed cloud call of this user (capacity, auth, unavailable). */
  readonly onCloudError?: (classification: CloudFailureReport) => void;
}

export interface CloudBackend {
  /** Bound to this user: every path and row it reads must carry this id. */
  forUser(userId: string, options?: CloudSessionOptions): CloudSession;
}
