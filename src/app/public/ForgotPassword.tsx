import { useRef, useState, type SyntheticEvent } from 'react';
import { useAuthService } from '../auth/AuthServiceContext';
import { normalizeEmail, validateEmail } from '../auth/validation';
import { Link } from '../router/Link';
import { authFailure } from '../../services/auth';
import { useConnectionGate } from '../connectivityOnly';
import { buttonClass, FormField } from './FormField';

/** Shown for every accepted request, so it never says whether the address has an account. */
export const RESET_REQUESTED_MESSAGE = 'If an account exists, you will receive an email';

const SHOWN_FAILURES = new Set(['network', 'cloud_unavailable', 'rate_limited']);

/**
 * Password recovery request (R-13.7 AC1). The outcome is the same for known and unknown
 * addresses. Only connectivity and rate-limit failures are reported, with fixed text.
 */
export default function ForgotPasswordView() {
  const gate = useConnectionGate('forgotPassword');
  const auth = useAuthService();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const problem = validateEmail(email);
    setError(problem);
    setFailure(null);
    setRequested(false);
    if (problem) {
      emailRef.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    try {
      const result = await auth.requestPasswordReset(normalizeEmail(email));
      if (result.ok) setRequested(true);
      else
        setFailure(
          SHOWN_FAILURES.has(result.error.kind)
            ? result.error.message
            : authFailure('unknown').message,
        );
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Forgot your password
      </h1>
      <p>
        Tell us the address you registered with and we will send a link to choose a new password.
      </p>
      <div role="alert">{failure ? <p className="font-medium">{failure}</p> : null}</div>
      <div role="status">
        {requested ? <p className="font-medium">{RESET_REQUESTED_MESSAGE}.</p> : null}
      </div>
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
          error={error}
          inputRef={emailRef}
          disabled={pending}
          required
        />
        <button
          type="submit"
          className={buttonClass}
          disabled={pending || gate.blocked}
          aria-busy={pending}
          {...gate.describedBy}
        >
          {pending ? 'Sending' : 'Send reset email'}
        </button>
        {gate.note}
      </form>
      <p className="text-sm">
        <Link to="/login" className="font-medium text-accent underline">
          Back to log in
        </Link>
      </p>
    </section>
  );
}
