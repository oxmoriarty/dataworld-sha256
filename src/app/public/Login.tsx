import { hasVerifiedHandoff } from '../auth/pendingEmail';
import { useLocation } from '../router/history';
import { ViewStub } from '../shell/ViewStub';

export default function LoginView() {
  const verified =
    new URLSearchParams(useLocation().search).get('verified') === '1' && hasVerifiedHandoff();
  return (
    <>
      {verified ? (
        <p role="status" className="mb-4 font-medium">
          Email verified. Log in to continue.
        </p>
      ) : null}
      <ViewStub
        title="Log in"
        description="Email and password login arrives with the authentication tasks."
      />
    </>
  );
}
