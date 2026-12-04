import type { ReactNode } from 'react';

/** A link to Basescan. It opens a new tab and never passes the opener or referrer (R-8.8 AC1). */
export function ExplorerLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (href === null) return <span>{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-accent underline"
    >
      {children}
      <span className="sr-only"> (opens Basescan in a new tab)</span>
    </a>
  );
}
