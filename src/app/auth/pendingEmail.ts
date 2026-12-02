/**
 * Hands the address from the registration screen to the verification screen. It lives only in
 * memory, so it never reaches the address bar, history or storage. A reload clears it and the
 * user types the address again. The password is never part of this.
 */
let pending = '';

export function setPendingEmail(email: string): void {
  pending = email;
}

export function getPendingEmail(): string {
  return pending;
}

/** Earliest time (ms since epoch) a new code may be requested. Survives leaving the screen. */
let resendDeadline = 0;

export function getResendDeadline(): number {
  return resendDeadline;
}

export function setResendDeadline(deadline: number): void {
  resendDeadline = deadline;
}

/** True only when the user came from the Verify screen, so `?verified=1` alone proves nothing. */
let verifiedHandoff = false;

export function setVerifiedHandoff(value: boolean): void {
  verifiedHandoff = value;
}

export function hasVerifiedHandoff(): boolean {
  return verifiedHandoff;
}

/** Forgets everything handed between screens: on logout, session change and after verification. */
export function clearHandoff(): void {
  pending = '';
  resendDeadline = 0;
  verifiedHandoff = false;
}
