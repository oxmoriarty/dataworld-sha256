import { useRef, useState, type SyntheticEvent } from 'react';
import { useAuthService } from '../auth/AuthServiceContext';
import { useCompleteReset } from '../auth/SessionActionsContext';
import { validateConfirmation, validatePassword } from '../auth/validation';
import { useLocation } from '../router/history';
import { Link } from '../router/Link';
import { createSessionStore, useOptionalSessionStore, useStoreSelector } from '../../state';
import { useConnectionGate } from '../connectivityOnly';
import { buttonClass, FormField } from './FormField';

type Field = 'password' | 'confirmation';
type Errors = Partial<Record<Field, string>>;

/** Used outside a session provider: never in recovery, so the form stays hidden. */
const NO_SESSION = createSessionStore();

const PARTIAL_FAILURE =
  'Your password may have been changed, but we could not finish. Log in with the new password. If that fails, request a new email.';
const LINK_FAILURE_PARAMS = ['error_code', 'error', 'error_description'] as const;

/**
 * True when the URL query or hash carries an Auth error. An expired, invalid or reused link
 * produces no auth event, so the page reads the error markers itself. Values are never shown.
 */
export function hasLinkError(search: string, hash: string): boolean {
  const sources = [search, hash].map((part) => new URLSearchParams(part.replace(/^[?#]/, '')));
  return sources.some((params) => LINK_FAILURE_PARAMS.some((name) => params.has(name)));
}

/**
 * Reset screen (R-13.7). The form exists only while the session store is in `recovery`. Without
 * it, or with an error in the link, the screen explains and offers a new email or login.
 */
export default function ResetPasswordView() {
  const gate = useConnectionGate('resetPassword');
  const auth = useAuthService();
  const completeReset = useCompleteReset();
  const store = useOptionalSessionStore() ?? NO_SESSION;
  const { search } = useLocation();
  const recovery = useStoreSelector(store, (state) => state.status === 'recovery');
  const linkError = hasLinkError(search, window.location.hash);

  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const found: Errors = {};
    const passwordError = validatePassword(password);
    if (passwordError) found.password = passwordError;
    const confirmationError = validateConfirmation(password, confirmation);
    if (confirmationError) found.confirmation = confirmationError;
    setErrors(found);
    setFailure(null);
    if (found.password) {
      passwordRef.current?.focus();
      return;
    }
    if (found.confirmation) {
      confirmationRef.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    try {
      const result = await (
        completeReset ?? ((value: string) => auth.completePasswordReset(value))
      )(password);
      setPassword('');
      setConfirmation('');
      if (result.ok) setDone(true);
      else if (result.error.kind === 'weak_password' || result.error.kind === 'same_password') {
        setFailure(result.error.message);
      } else setFailure(PARTIAL_FAILURE);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  if (done) {
    return (
      <section aria-labelledby="view-title" className="max-w-prose space-y-4">
        <h1 id="view-title" className="text-2xl font-semibold">
          Reset your password
        </h1>
        <h2 className="text-lg font-semibold">Password changed</h2>
        <p role="status">Your password has been changed. Other devices have been signed out.</p>
      </section>
    );
  }

  if (linkError || !recovery) {
    return (
      <section aria-labelledby="view-title" className="max-w-prose space-y-4">
        <h1 id="view-title" className="text-2xl font-semibold">
          Reset your password
        </h1>
        <h2 className="text-lg font-semibold">This link is no longer valid</h2>
        <p role="alert">
          The reset link has expired, was already used or is not valid. Links can stop working when
          an email scanner opens them first.
        </p>
        <p>
          <Link to="/forgot-password" className="font-medium text-accent underline">
            Request a new email
          </Link>
        </p>
        <p>
          <Link to="/login" className="font-medium text-accent underline">
            Log in
          </Link>
        </p>
      </section>
    );
  }

  const errorCount = Object.keys(errors).length;
  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Reset your password
      </h1>
      <h2 className="text-lg font-semibold">Choose a new password</h2>
      <div role="alert">
        {errorCount > 0 ? (
          <p className="font-medium">
            {errorCount === 1
              ? '1 field needs attention.'
              : `${String(errorCount)} fields need attention.`}
          </p>
        ) : null}
        {failure ? (
          <>
            <p className="font-medium">{failure}</p>
            <p className="text-sm">
              <Link to="/forgot-password" className="font-medium text-accent underline">
                Request a new email
              </Link>
            </p>
          </>
        ) : null}
      </div>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        aria-busy={pending}
        className="space-y-4"
      >
        <FormField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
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
          label="Repeat the new password"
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
          {pending ? 'Saving' : 'Change password'}
        </button>
        {gate.note}
      </form>
    </section>
  );
}
