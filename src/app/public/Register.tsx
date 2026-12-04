import { useRef, useState, type SyntheticEvent } from 'react';
import { useAuthService } from '../auth/AuthServiceContext';
import { setPendingEmail, setResendDeadline } from '../auth/pendingEmail';
import {
  normalizeEmail,
  normalizeFullName,
  validateConfirmation,
  validateEmail,
  validateFullName,
  validatePassword,
} from '../auth/validation';
import { Link } from '../router/Link';
import { useConnectionGate } from '../connectivityOnly';
import { buttonClass, FormField } from './FormField';

const RESEND_COOLDOWN_MS = 60_000;

type Field = 'fullName' | 'email' | 'password' | 'confirmation';
type Errors = Partial<Record<Field, string>>;

/** Registration (R-13.1). No wallet UI or request: the wallet is independent of the account. */
export default function RegisterView() {
  const gate = useConnectionGate('register');
  const auth = useAuthService();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const busy = useRef(false);
  const fullNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const outcomeHeading = useRef<HTMLHeadingElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const found: Errors = {};
    const checks: [Field, string | null][] = [
      ['fullName', validateFullName(fullName)],
      ['email', validateEmail(email)],
      ['password', validatePassword(password)],
      ['confirmation', validateConfirmation(password, confirmation)],
    ];
    for (const [field, message] of checks) if (message) found[field] = message;
    setErrors(found);
    setFailure(null);
    const first = checks.find(([, message]) => message !== null);
    if (first) {
      const target = {
        fullName: fullNameRef,
        email: emailRef,
        password: passwordRef,
        confirmation: confirmationRef,
      }[first[0]];
      target.current?.focus();
      return;
    }

    busy.current = true;
    setPending(true);
    try {
      const address = normalizeEmail(email);
      const result = await auth.register({
        fullName: normalizeFullName(fullName),
        email: address,
        password,
      });
      if (result.ok) {
        setPendingEmail(address);
        // The signup email counts as the first send, so Resend starts in cooldown.
        setResendDeadline(Date.now() + RESEND_COOLDOWN_MS);
        setPassword('');
        setConfirmation('');
        setSentTo(address);
        queueMicrotask(() => outcomeHeading.current?.focus());
      } else {
        setFailure(result.error.message);
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  if (sentTo !== null) {
    return (
      <section aria-labelledby="view-title" className="max-w-prose space-y-4">
        <h1 id="view-title" ref={outcomeHeading} tabIndex={-1} className="text-2xl font-semibold">
          Check your email
        </h1>
        <p role="status">
          We asked for a verification code to be sent to {sentTo}. Email can take a few minutes and
          may land in your spam folder. If you already have an account with this address, log in
          instead.
        </p>
        <p>
          <Link to="/verify-email" className="font-medium text-accent underline">
            Enter your verification code
          </Link>
        </p>
      </section>
    );
  }

  const errorCount = Object.keys(errors).length;
  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Create an account
      </h1>
      <p className="text-fg-muted">
        Your email address and password are used to sign in. We send a verification code to the
        address you enter.
      </p>
      <p>
        Before you register, read what Data World stores, who can read it and how to delete it in
        the{' '}
        <Link
          to="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-accent underline"
        >
          privacy notice (opens in a new tab)
        </Link>
        .
      </p>
      <div role="alert" className="min-h-0">
        {errorCount > 0 ? (
          <p className="font-medium">
            {errorCount === 1
              ? '1 field needs attention.'
              : `${String(errorCount)} fields need attention.`}
          </p>
        ) : null}
        {failure ? <p className="font-medium">{failure}</p> : null}
      </div>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        aria-busy={pending}
        className="space-y-4"
      >
        <FormField
          label="Full name"
          name="fullName"
          autoComplete="name"
          value={fullName}
          onChange={(event) => {
            setFullName(event.target.value);
          }}
          error={errors.fullName}
          inputRef={fullNameRef}
          disabled={pending}
          required
        />
        <FormField
          label="Email address"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
          error={errors.email}
          inputRef={emailRef}
          disabled={pending}
          required
        />
        <FormField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="8 to 72 characters."
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          error={errors.password}
          inputRef={passwordRef}
          disabled={pending}
          required
        />
        <FormField
          label="Confirm password"
          name="confirmation"
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(event) => {
            setConfirmation(event.target.value);
          }}
          error={errors.confirmation}
          inputRef={confirmationRef}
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
          {pending ? 'Creating account' : 'Create account'}
        </button>
        {gate.note}
      </form>
      <p className="text-sm">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-accent underline">
          Log in
        </Link>
      </p>
    </section>
  );
}
