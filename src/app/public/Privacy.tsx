/**
 * Public privacy notice skeleton (R-19.5, design 12.7). Each row follows a statement of the
 * design table. The final wording is not approved yet, so every row is marked as a placeholder.
 * This page imports nothing from protected code.
 */
const STATEMENTS: readonly { topic: string; text: string }[] = [
  {
    topic: 'Account',
    text: 'Supabase Auth holds your account email and a password hash. Your full name is kept in user metadata. There is no separate profiles table.',
  },
  {
    topic: 'Application data',
    text: 'Worlds, entities, relationships, layouts, scenarios, results and reports are stored in Supabase.',
  },
  {
    topic: 'Provenance records',
    text: 'Provenance event payloads and salts are stored in Supabase. They are readable by you and by authorized project administrators.',
  },
  {
    topic: 'Files and backups',
    text: 'Optional original CSV files and cloud backups are kept in private storage buckets.',
  },
  {
    topic: 'This device',
    text: 'Your session is kept in browser storage. A per-user IndexedDB cache holds data including salts, the outbox and import state. This cache is not end-to-end encrypted. Limits of sealing and purging are explained here.',
  },
  {
    topic: 'Offline files',
    text: 'The service worker caches static application files. It does not cache private data.',
  },
  {
    topic: 'Base Sepolia',
    text: 'On Base Sepolia only the 32-byte event hash is written, together with the submitting address, the contract address, the transaction hash and the block time.',
  },
  {
    topic: 'Public chain data',
    text: 'Chain data is public, permanent and cannot be deleted. Anchors from the same address can be linked to each other. A dedicated wallet is advised. Verification bundles reveal the payload and the salt.',
  },
  {
    topic: 'Transport and access',
    text: 'Data travels over HTTPS. Authentication, row-level security and private storage separate users from each other. Data is not end-to-end encrypted, and administrators and hosting providers may be able to access it.',
  },
  {
    topic: 'Email delivery',
    text: 'Verification and recovery emails are sent through a Gmail account run by the administrator, so Google sees the recipient and the content.',
  },
  {
    topic: 'Logs',
    text: 'Hosting, Supabase and RPC providers may log IP addresses.',
  },
  {
    topic: 'Logout, deletion and account removal',
    text: 'What happens to the local cache at logout, how data deletion works, and the difference between deleting your data and removing your account are described here. The account is removed by the administrator.',
  },
];

export default function PrivacyView() {
  return (
    <section aria-labelledby="view-title" className="max-w-prose space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Privacy notice
      </h1>
      <p role="note" className="rounded-md border-2 border-fg p-3 text-sm font-medium">
        Placeholder: the final wording of this notice has not been approved. The statements below
        are a skeleton and may change.
      </p>
      <dl className="space-y-3">
        {STATEMENTS.map((statement) => (
          <div key={statement.topic}>
            <dt className="font-semibold">{statement.topic}</dt>
            <dd>
              {statement.text}{' '}
              <span className="text-sm text-fg-muted">(Placeholder text, not final.)</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
