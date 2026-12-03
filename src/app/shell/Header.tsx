import { Wallet } from 'lucide-react';
import { useState } from 'react';
import { WorldSwitcher } from '../worlds/WorldSwitcher';
import { Link } from '../router/Link';
import { useLocation } from '../router/history';
import { LogoutControls } from '../auth/LogoutControls';
import { appNav } from './nav';
import { CloudNotices } from './CloudNotices';
import { SessionBanner } from './SessionBanner';
import { SyncConflicts } from '../sync/ConflictDialog';
import { IntegrityNotice } from '../sync/IntegrityNotice';
import { OperationIssues } from '../sync/OperationIssues';
import { DeletedInCloudNotice, SyncDetails, SyncStatus } from './SyncStatus';

export type ShellVariant = 'public' | 'app';

const publicNav = [
  { to: '/login', label: 'Log in' },
  { to: '/register', label: 'Register' },
];

const linkClass =
  'rounded-md px-3 py-2 text-sm font-medium text-fg-inverse-muted hover:bg-canvas-700 hover:text-fg-inverse aria-[current=page]:bg-canvas-700 aria-[current=page]:text-fg-inverse';

const chipClass =
  'inline-flex min-h-9 items-center gap-2 rounded-md border border-border-on-dark px-3 text-sm text-fg-inverse-muted';

export function Header({ variant }: { variant: ShellVariant }) {
  const { pathname } = useLocation();
  const [syncOpen, setSyncOpen] = useState(false);
  const items = variant === 'app' ? appNav : publicNav;
  return (
    <header className="on-dark bg-canvas-900 text-fg-inverse print:hidden">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Link
          to={variant === 'app' ? '/app' : '/'}
          className="mr-auto rounded-md text-lg font-semibold"
        >
          Data World
        </Link>
        {variant === 'app' && (
          <div className="flex flex-wrap items-center gap-2">
            <WorldSwitcher chipClass={chipClass} />
            <SyncStatus
              chipClass={chipClass}
              open={syncOpen}
              onToggle={() => {
                setSyncOpen((v) => !v);
              }}
            />
            <p className={chipClass}>
              <Wallet aria-hidden="true" size={16} />
              Wallet: not connected
            </p>
          </div>
        )}
      </div>
      <nav
        aria-label={variant === 'app' ? 'Application' : 'Account'}
        className="border-t border-border-on-dark"
      >
        <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 py-2">
          {items.map((item) => (
            <li key={item.to} className="shrink-0">
              <Link
                to={item.to}
                className={linkClass}
                aria-current={pathname === item.to ? 'page' : undefined}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {variant === 'app' && (
        <div className="mx-auto flex max-w-6xl justify-end px-4 pb-3">
          <LogoutControls />
        </div>
      )}
      {variant === 'app' && (
        <div className="bg-surface-subtle text-fg">
          <SessionBanner />
          <SyncDetails open={syncOpen} />
          <DeletedInCloudNotice />
          <SyncConflicts />
          <OperationIssues />
          <IntegrityNotice />
          <CloudNotices />
        </div>
      )}
    </header>
  );
}
