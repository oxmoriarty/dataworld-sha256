import { useRef, useState, type SyntheticEvent } from 'react';
import { useAuthService } from '../auth/AuthServiceContext';
import { hasVerifiedHandoff, setPendingEmail } from '../auth/pendingEmail';
import { normalizeEmail, validateEmail } from '../auth/validation';
import { navigate, useLocation } from '../router/history';
import { Link } from '../router/Link';
import { useConnectionGate } from '../connectivityOnly';
import { buttonClass, FormField } from './FormField';

type Field = 'email' | 'password';
type Errors = Partial<Record<Field, string>>;

/**
 * Email and password login (R-13.3). Every credential failure shows one message, so the screen
 * never says which part was wrong. A successful login needs no navigation here: the session store
 * changes and the route guard sends the user to a safe `next` or `/app`. The password is held
 * only in the field and in the call, and is cleared after every attempt.
 */
export default function LoginView() {
  const gate = useConnectionGate('login');
  const auth = useAuthService();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const verified = params.get('verified') === '1' && hasVerifiedHandoff();
  const expired = params.get('reason') === 'expired';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const found: Errors = {};
    const emailError = validateEmail(email);
    if (emailError) found.email = emailError;
    if (password.length === 0) found.password = 'Enter your password.';
    setErrors(found);
    setFailure(null);
    if (found.email) {
      emailRef.current?.focus();
      return;
    }
    if (found.password) {
      passwordRef.current?.focus();
      return;
    }

    busy.current = true;
    setPending(true);
    try {
      const address = normalizeEmail(email);
      const result = await auth.login(address, password);
      setPassword('');
      if (result.ok) return;
      if (result.error.kind === 'email_not_confirmed') {
        setPendingEmail(address);
        navigate('/verify-email');
        return;
      }
      setFailure(result.error.message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  const errorCount = Object.keys(errors).length;
  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Log in
      </h1>
      {expired ? (
        <div role="alert" className="space-y-1 rounded-md border-2 border-fg p-4">
          <h2 className="text-lg font-semibold">Your session has expired</h2>
          <p>
            You were signed out for your security. The application stays locked until you log in
            again. Data on this device is kept.
          </p>
        </div>
      ) : null}
      {verified ? (
        <p role="status" className="font-medium">
          Email verified. Log in to continue.
        </p>
      ) : null}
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
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          error={errors.password}
          inputRef={passwordRef}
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
          {pending ? 'Logging in' : 'Log in'}
        </button>
        {gate.note}
      </form>
      <p className="text-sm">
        <Link to="/forgot-password" className="font-medium text-accent underline">
          Forgot your password?
        </Link>
      </p>
      <p className="text-sm">
        No account yet?{' '}
        <Link to="/register" className="font-medium text-accent underline">
          Create an account
        </Link>
      </p>
    </section>
  );
}
