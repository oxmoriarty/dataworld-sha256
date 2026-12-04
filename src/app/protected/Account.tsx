import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useAuthService } from '../auth/AuthServiceContext';
import { LogoutControls } from '../auth/LogoutControls';
import {
  normalizeFullName,
  validateConfirmation,
  validateFullName,
  validatePassword,
} from '../auth/validation';
import {
  ACCOUNT_REMOVAL_HOW_TO,
  ACCOUNT_REMOVAL_NOTICE,
} from '../../services/storage/deletionWording';
import { DataAndStoragePanel } from './DataAndStorage';
import { Link } from '../router/Link';
import { useConnectionGate } from '../connectivityOnly';
import { WalletPanel } from '../wallet/WalletPanel';
import { buttonClass, FormField } from '../public/FormField';
import type { AuthProfile } from '../../services/auth';

const PANEL = 'space-y-2 rounded-md border border-border p-4';

function NameForm({ profile, onSaved }: { profile: AuthProfile; onSaved: (name: string) => void }) {
  const auth = useAuthService();
  const gate = useConnectionGate('accountName');
  const [fullName, setFullName] = useState(profile.fullName);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const ref = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const problem = validateFullName(fullName);
    setError(problem);
    setFailure(null);
    setSaved(false);
    if (problem) {
      ref.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    try {
      const name = normalizeFullName(fullName);
      const result = await auth.updateProfile({ fullName: name });
      if (result.ok) {
        setFullName(name);
        setSaved(true);
        onSaved(name);
      } else setFailure(result.error.message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-busy={pending}
      className="space-y-3"
    >
      <FormField
        label="Full name"
        name="fullName"
        autoComplete="name"
        value={fullName}
        onChange={(event) => {
          setFullName(event.target.value);
        }}
        error={error}
        inputRef={ref}
        disabled={pending}
        required
      />
      <button
        type="submit"
        className={buttonClass}
        disabled={pending || gate.blocked}
        {...gate.describedBy}
      >
        {pending ? 'Saving' : 'Save name'}
      </button>
      {gate.note}
      <div role="status">{saved ? <p className="font-medium">Name saved.</p> : null}</div>
      <div role="alert">{failure ? <p className="font-medium">{failure}</p> : null}</div>
    </form>
  );
}

function PasswordForm() {
  const auth = useAuthService();
  const gate = useConnectionGate('accountPassword');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirmation?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const found: { password?: string; confirmation?: string } = {};
    const passwordError = validatePassword(password);
    if (passwordError) found.password = passwordError;
    const confirmationError = validateConfirmation(password, confirmation);
    if (confirmationError) found.confirmation = confirmationError;
    setErrors(found);
    setFailure(null);
    setSaved(false);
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
      const result = await auth.changePassword(password);
      setPassword('');
      setConfirmation('');
      if (result.ok) setSaved(true);
      else setFailure(result.error.message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-busy={pending}
      className="space-y-3"
    >
      <FormField
        label="New password"
        name="newPassword"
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
        {...gate.describedBy}
      >
        {pending ? 'Saving' : 'Change password'}
      </button>
      {gate.note}
      <div role="status">{saved ? <p className="font-medium">Password changed.</p> : null}</div>
      <div role="alert">{failure ? <p className="font-medium">{failure}</p> : null}</div>
    </form>
  );
}

/** Account settings (R-13.8). Shows name and email only. No password, token or key is rendered. */
export default function AccountView() {
  const auth = useAuthService();
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void auth.currentProfile().then((result) => {
      if (!active) return;
      if (result.ok) setProfile(result.value);
      else setLoadFailure(result.error.message);
    });
    return () => {
      active = false;
    };
  }, [auth]);

  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-6">
      <h1 id="view-title" className="text-2xl font-semibold">
        Account
      </h1>

      <section aria-labelledby="profile-title" className={PANEL}>
        <h2 id="profile-title" className="text-lg font-semibold">
          Profile
        </h2>
        {profile ? (
          <>
            <p>
              Email: <span data-testid="account-email">{profile.email}</span>
            </p>
            <NameForm
              profile={profile}
              onSaved={(fullName) => {
                setProfile({ ...profile, fullName });
              }}
            />
          </>
        ) : loadFailure ? (
          <p role="alert" className="font-medium">
            {loadFailure}
          </p>
        ) : (
          <p role="status">Loading</p>
        )}
      </section>

      <section aria-labelledby="password-title" className={PANEL}>
        <h2 id="password-title" className="text-lg font-semibold">
          Change password
        </h2>
        <PasswordForm />
      </section>

      <section aria-labelledby="signout-title" className={PANEL}>
        <h2 id="signout-title" className="text-lg font-semibold">
          Sign out
        </h2>
        <LogoutControls tone="on-light" />
      </section>

      <section aria-labelledby="wallet-title" className={PANEL}>
        <h2 id="wallet-title" className="text-lg font-semibold">
          Wallet
        </h2>
        <p className="text-fg-muted">
          Your wallet is separate from your account. It is needed only to submit a record to Base
          Sepolia. The address is not stored with your account, and signing out or changing your
          password does not touch your wallet.
        </p>
        <WalletPanel />
      </section>

      <section aria-labelledby="storage-title" className={PANEL}>
        <h2 id="storage-title" className="text-lg font-semibold">
          Data and Storage
        </h2>
        <DataAndStoragePanel />
      </section>

      <section aria-labelledby="removal-title" className={PANEL}>
        <h2 id="removal-title" className="text-lg font-semibold">
          Account removal
        </h2>
        <p>{ACCOUNT_REMOVAL_NOTICE}</p>
        <p data-testid="account-removal-how-to">{ACCOUNT_REMOVAL_HOW_TO}</p>
      </section>

      <p className="text-sm">
        <Link to="/privacy" className="font-medium text-accent underline">
          Privacy notice
        </Link>
      </p>
    </section>
  );
}
