/**
 * How the runner treats a failed push (design 5.5, R-17.5, R-14.7, R-14.8).
 *
 * The repositories answer with an `AppError`, which has no room for the class of a failure
 * (a lost connection and a full database both read as `unavailable`). The cloud adapters report the
 * classification of every failed call through `onCloudError`; the sync service reads the last one
 * through a `FailureProbe` that belongs to the push side only. Nothing here sees server text.
 */

export type FailureClass =
  | 'offline'
  | 'cloud_unavailable'
  | 'transient'
  | 'auth'
  | 'capacity'
  | 'too_large'
  | 'permanent'
  | 'unknown';

/** The part of an adapter classification the sync service reads. */
export interface FailureReport {
  readonly class: string;
  readonly capacityKind?: 'space' | 'service';
}

/** Collects the classification of the failed calls of one operation. Written by the adapter, read by the runner. */
export interface FailureProbe {
  report(classification: FailureReport): void;
  /** Forgets earlier failures. The runner calls it before each operation. */
  reset(): void;
  /** The last failure since `reset`, or null. */
  last(): { readonly class: FailureClass; readonly capacityKind?: 'space' | 'service' } | null;
}

const CLASSES: readonly string[] = [
  'offline',
  'cloud_unavailable',
  'transient',
  'auth',
  'capacity',
  'too_large',
  'permanent',
  'unknown',
];

export function createFailureProbe(): FailureProbe {
  let latest: ReturnType<FailureProbe['last']> = null;
  return {
    report(c) {
      latest = {
        class: CLASSES.includes(c.class) ? (c.class as FailureClass) : 'unknown',
        ...(c.capacityKind === undefined ? {} : { capacityKind: c.capacityKind }),
      };
    },
    reset() {
      latest = null;
    },
    last: () => latest,
  };
}

/** Why an operation is `blocked` (the stored `blockReason`). */
export const BLOCK_REASONS = ['capacity', 'deleted_in_cloud', 'revision_conflict'] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

/** First delay of the exponential backoff (design 5.5). */
export const BACKOFF_BASE_MS = 1000;
/** The backoff never waits longer than this. */
export const BACKOFF_CAP_MS = 5 * 60 * 1000;
/** How often an operation blocked by capacity is tried again while the app is open (design 5.10). */
export const CAPACITY_RETRY_MS = 15 * 60 * 1000;
/** An `unknown` failure is retried this many times in all, then the operation is `failed`. */
export const UNKNOWN_ATTEMPTS = 3;

/**
 * Delay before the next try after `attempts` tries: 1 s, 2 s, 4 s, ... capped at 5 minutes, with
 * jitter that takes between half and all of the delay. `random` returns a number in [0, 1).
 */
export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const exponent = Math.max(0, Math.min(attempts - 1, 30));
  const base = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** exponent);
  return Math.round(base * (0.5 + 0.5 * Math.min(0.999999, Math.max(0, random()))));
}
