/**
 * Typed application errors. Every error carries a fixed, safe `message`. Messages never echo
 * user values, credentials, SQL, URLs or stack data, and there are no backend-specific codes.
 */

export type ResourceKind =
  | 'world'
  | 'scenario'
  | 'scenario_result'
  | 'impact_report'
  | 'layout'
  | 'provenance_event'
  | 'anchor_transaction'
  | 'verification_check'
  | 'stored_file'
  | 'notice';

export type ConflictReason = 'already_exists' | 'revision_mismatch' | 'invalid_transition';

export interface ValidationIssue {
  readonly field: string;
  readonly issue: string;
}

export interface NotFoundError {
  readonly kind: 'not_found';
  readonly resource: ResourceKind;
  readonly id?: string;
  readonly message: string;
}

export interface ValidationError {
  readonly kind: 'validation';
  readonly issues: readonly ValidationIssue[];
  readonly message: string;
}

export interface ConflictError {
  readonly kind: 'conflict';
  readonly resource: ResourceKind;
  readonly reason: ConflictReason;
  readonly message: string;
}

export interface UnavailableError {
  readonly kind: 'unavailable';
  readonly message: string;
}

export interface PermissionDeniedError {
  readonly kind: 'permission_denied';
  readonly message: string;
}

export interface IntegrityError {
  readonly kind: 'integrity';
  readonly resource: ResourceKind;
  readonly id?: string;
  readonly message: string;
}

export interface InternalError {
  readonly kind: 'internal';
  readonly message: string;
}

export type AppError =
  | NotFoundError
  | ValidationError
  | ConflictError
  | UnavailableError
  | PermissionDeniedError
  | IntegrityError
  | InternalError;

export function notFound(resource: ResourceKind, id?: string): NotFoundError {
  const base = {
    kind: 'not_found',
    resource,
    message: 'The requested item was not found.',
  } as const;
  return id === undefined ? base : { ...base, id };
}

export function validation(issues: readonly ValidationIssue[]): ValidationError {
  return { kind: 'validation', issues, message: 'The submitted data is not valid.' };
}

export function conflict(resource: ResourceKind, reason: ConflictReason): ConflictError {
  return {
    kind: 'conflict',
    resource,
    reason,
    message: 'The change conflicts with existing data.',
  };
}

export function unavailable(): UnavailableError {
  return { kind: 'unavailable', message: 'The service is currently unavailable.' };
}

export function permissionDenied(): PermissionDeniedError {
  return { kind: 'permission_denied', message: 'You do not have permission to do this.' };
}

export function integrity(resource: ResourceKind, id?: string): IntegrityError {
  const base = {
    kind: 'integrity',
    resource,
    message: 'Stored data failed an integrity check.',
  } as const;
  return id === undefined ? base : { ...base, id };
}

/** Only adapters produce this, explicitly. It is never created from an unclassified throw. */
export function internal(): InternalError {
  return { kind: 'internal', message: 'An internal error occurred.' };
}
