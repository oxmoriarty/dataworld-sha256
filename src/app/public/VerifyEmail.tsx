import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useAuthService } from '../auth/AuthServiceContext';
import {
  clearHandoff,
  getPendingEmail,
  getResendDeadline,
  setResendDeadline,
  setVerifiedHandoff,
} from '../auth/pendingEmail';
import {
  CODE_LENGTH,
  normalizeCode,
  normalizeEmail,
  validateCode,
  validateEmail,
} from '../auth/validation';
import { navigate } from '../router/history';
import { useConnectionGate } from '../connectivityOnly';
import { buttonClass, FormField, secondaryButtonClass } from './FormField';

const SIGN_IN_WAIT_MS = 8000;

export const RESEND_COOLDOWN_SECONDS = 60;

/** Counts down whole seconds from a deadline, so a throttled timer cannot stretch the wait. */
function useCooldown(): { secondsLeft: number; start: () => void } {
  const [deadline, setDeadline] = useState<number | null>(() => {
    const saved = getResendDeadline();
    return saved > Date.now() ? saved : null;
  });
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (deadline === null) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) setDeadline(null);
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => {
      clearInterval(timer);
    };
  }, [deadline]);

  return {
    secondsLeft,
    start: () => {
      const next = Date.now() + RESEND_COOLDOWN_SECONDS * 1000;
      setResendDeadline(next);
      setDeadline(next);
    },
  };
}

type Notice = { kind: 'error' | 'info'; text: string } | null;

/** Email verification by 6-digit code (R-13.1 AC4 to AC8). No wallet UI or request. */
export default function VerifyEmailView() {
  const verifyGate = useConnectionGate('verifyEmail');
  const resendGate = useConnectionGate('resendCode');
  const auth = useAuthService();
  const [email, setEmail] = useState(() => getPendingEmail());
  const [code, setCode] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const verifyBusy = useRef(false);
  const resendBusy = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const cooldown = useCooldown();
  // Focus moves after the inputs are enabled again, because a disabled input cannot take focus.
  const [codeFocusRequests, setCodeFocusRequests] = useState(0);
  useEffect(() => {
    if (codeFocusRequests > 0) codeRef.current?.focus();
  }, [codeFocusRequests]);

  // If the session store never follows a signed_in outcome, give the form back.
  useEffect(() => {
    if (!signedIn) return undefined;
    const timer = setTimeout(() => {
      setSignedIn(false);
      setNotice({
        kind: 'error',
        text: 'Your email is verified, but sign-in did not finish. Log in to continue.',
      });
    }, SIGN_IN_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [signedIn]);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (verifyBusy.current) return;
    const emailProblem = validateEmail(email);
    const codeProblem = validateCode(code);
    setEmailError(emailProblem);
    setCodeError(codeProblem);
    setNotice(null);
    if (emailProblem) {
      emailRef.current?.focus();
      return;
    }
    if (codeProblem) {
      codeRef.current?.focus();
      return;
    }

    verifyBusy.current = true;
    setVerifying(true);
    try {
      const result = await auth.verifyEmailCode(normalizeEmail(email), normalizeCode(code));
      if (!result.ok) {
        if (result.error.kind === 'invalid_code') {
          setCodeError(
            `${result.error.message} Check the digits, or request a new code. A code works once.`,
          );
          setCodeFocusRequests((count) => count + 1);
        } else {
          // Not a problem with the digits, so the code field is not marked invalid.
          setNotice({ kind: 'error', text: result.error.message });
        }
        return;
      }
      setCode('');
      clearHandoff();
      if (result.value.status === 'signed_in') {
        // The session store changes and the route guard leaves this page.
        setSignedIn(true);
      } else {
        setVerifiedHandoff(true);
        navigate('/login?verified=1', { replace: true });
      }
    } finally {
      verifyBusy.current = false;
      setVerifying(false);
    }
  };

  const resend = async () => {
    if (resendBusy.current || cooldown.secondsLeft > 0) return;
    const emailProblem = validateEmail(email);
    setEmailError(emailProblem);
    setNotice(null);
    if (emailProblem) {
      emailRef.current?.focus();
      return;
    }
    resendBusy.current = true;
    setResending(true);
    try {
      const result = await auth.resendVerification(normalizeEmail(email));
      if (result.ok) {
        cooldown.start();
        setNotice({
          kind: 'info',
          text: 'A new code was requested. Email can take a few minutes and may land in your spam folder.',
        });
      } else {
        if (result.error.kind === 'rate_limited') cooldown.start();
        setNotice({ kind: 'error', text: result.error.message });
      }
    } finally {
      resendBusy.current = false;
      setResending(false);
    }
  };

  const pending = verifying || signedIn;
  const waiting = cooldown.secondsLeft > 0;
  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Verify your email
      </h1>
      <p className="text-fg-muted">
        Enter the {String(CODE_LENGTH)}-digit code from the verification email. The email can take a
        few minutes and may be in your spam folder.
      </p>
      <div role="status">
        {signedIn ? <p className="font-medium">Email verified. Signing you in.</p> : null}
        {notice?.kind === 'info' ? <p>{notice.text}</p> : null}
      </div>
      <div role="alert">{notice?.kind === 'error' ? <p>{notice.text}</p> : null}</div>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        aria-busy={pending}
        className="space-y-4"
      >
        <FormField
          label="Email address"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
          error={emailError}
          inputRef={emailRef}
          disabled={pending}
          required
        />
        <FormField
          label="Verification code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={CODE_LENGTH + 2}
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
          error={codeError}
          inputRef={codeRef}
          disabled={pending}
          required
        />
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className={buttonClass}
            disabled={pending || verifyGate.blocked}
            aria-busy={verifying}
            {...verifyGate.describedBy}
          >
            {verifying ? 'Verifying' : 'Verify email'}
          </button>
          {verifyGate.note}
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={pending || resending || waiting || resendGate.blocked}
            aria-busy={resending}
            {...resendGate.describedBy}
            onClick={() => void resend()}
          >
            Resend code
          </button>
          {resendGate.note}
          {waiting ? (
            <span className="text-sm text-fg-muted">
              You can request another code in {String(cooldown.secondsLeft)} s.
            </span>
          ) : null}
        </div>
      </form>
    </section>
  );
}
