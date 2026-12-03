/**
 * Content of the public privacy notice (R-19.5, design 12.7, P14.2). Pure data with no imports,
 * so the public page stays free of protected code.
 *
 * Every statement names its source in the design (`source`). `docs/privacy-notice.md` repeats the
 * table and a test keeps the two in step. A statement with no source does not belong here.
 *
 * `syncDependent` marks sentences that rest on the sync stages (a copy of every world on the
 * device, synced to Supabase, design 16.1). Stage 3 is active, so they describe the running app;
 * they are listed in the docs so they are re-checked whenever sync behaviour changes.
 */
export interface NoticeStatement {
  readonly id: string;
  readonly text: string;
  /** Design sections and requirements the sentence rests on. */
  readonly source: string;
  readonly syncDependent?: true;
}

export interface NoticeSection {
  readonly id: string;
  readonly heading: string;
  readonly statements: readonly NoticeStatement[];
}

/** The same sentences the deletion controls show (`services/storage/deletionWording`). */
export const NOTICE_ACCOUNT_UNAFFECTED =
  'Your account is unaffected. Only application data is deleted.';
export const NOTICE_ACCOUNT_REMOVAL =
  'Removing your account is handled by the administrator. Deleting your application data does not remove your account. Contact the administrator to have your account removed. Removing the account does not by itself remove Storage files, backups or bundles you hold, copies in browsers, or anchors on the chain.';
export const NOTICE_ON_CHAIN =
  'Anchors already recorded on Base Sepolia are public and permanent. They stay on the chain, and deleting a record does not remove them.';

export const NOTICE_INTRO =
  'This page explains what Data World stores, where it is stored, who can read it and how to delete it. It is static text and shows none of your data.';

export const NOTICE_SECTIONS: readonly NoticeSection[] = [
  {
    id: 'supabase',
    heading: 'What is stored in Supabase',
    statements: [
      {
        id: 'supabase-account',
        text: 'Supabase Auth holds your email address and a password hash. Your full name is kept in the user metadata of your account. There is no separate profile table.',
        source: '3.5, 4.2',
      },
      {
        id: 'supabase-data',
        text: 'Your worlds, with their entities, relationships, layouts, scenarios, results and reports, are saved in Supabase.',
        source: '4.2, 16.1',
      },
      {
        id: 'supabase-provenance',
        text: 'Provenance records are saved in Supabase together with their canonical payload and their salt. You can read them. Authorized project administrators can read them too.',
        source: '4.2, 12.1',
      },
      {
        id: 'supabase-files',
        text: 'If you choose to keep original CSV files or cloud backups, they are stored in private storage buckets.',
        source: '4.4',
      },
    ],
  },
  {
    id: 'device',
    heading: 'What is stored on this device',
    statements: [
      {
        id: 'device-session',
        text: 'Your login session is kept in browser storage.',
        source: '3.5.1',
      },
      {
        id: 'device-copy',
        text: 'Data World keeps a copy of your worlds on this device, in an IndexedDB database for your user, and syncs it with Supabase. Each sync downloads all of your worlds, scenarios, layouts and provenance records, including the salts of provenance records, whether or not you have opened them on this device. The copy also holds changes that are waiting to be sent and imports that are in progress.',
        source: '5.1, 5.8, 16.1',
        syncDependent: true,
      },
      {
        id: 'device-unencrypted',
        text: 'The copy on this device is not end-to-end encrypted. Sealing it and removing it at logout keep it from other Data World users of the same browser. They do not keep it from someone who can use your browser profile or its developer tools.',
        source: '3.5.1, 5.1, 5.8, R-16.5 AC3',
      },
      {
        id: 'device-service-worker',
        text: 'The service worker stores static application files so the public pages can load again without a connection. It holds no private data and does not store requests to Supabase or to the RPC host.',
        source: '5.7',
      },
      {
        id: 'device-public-assets',
        text: 'The application code and the synthetic sample CSV files are public. Anyone with the web address can download them. They contain no user data.',
        source: '12.6, 12.8',
      },
    ],
  },
  {
    id: 'logout',
    heading: 'What happens when you log out',
    statements: [
      {
        id: 'logout-default',
        text: 'When you log out, the copy of your data on this device is removed by default. You can choose to keep it, sealed, instead.',
        source: '5.8',
        syncDependent: true,
      },
      {
        id: 'logout-unsynced',
        text: 'If some changes have not been synced yet, you are asked first. You can export a backup, log out anyway, or cancel.',
        source: '5.8',
        syncDependent: true,
      },
      {
        id: 'logout-offline',
        text: 'If the cloud cannot be reached, keeping the sealed copy is the default choice, because a removed copy cannot be rebuilt until the cloud is back.',
        source: '5.8, R-16.5 AC5',
        syncDependent: true,
      },
    ],
  },
  {
    id: 'chain',
    heading: 'What is written to Base Sepolia',
    statements: [
      {
        id: 'chain-written',
        text: 'Only the 32-byte event hash is written, together with what every transaction records: the address of the wallet that sent it, the contract address, the transaction hash and the block time. Nothing else from the record, the dataset or your account is written.',
        source: '10.1, 10.4',
      },
      {
        id: 'chain-public',
        text: 'Chain data is public and permanent. It cannot be deleted or changed by Data World or by anyone else. Anyone can see the wallet address and the time of each anchor.',
        source: '10.1, 10.7',
      },
      {
        id: 'chain-linkable',
        text: 'Anyone can link anchors that were made from the same address. If that matters to you, use a dedicated wallet address for Data World.',
        source: '10.7',
      },
      {
        id: 'chain-hash',
        text: 'A hash reveals nothing about the record by itself. Anyone who is given the payload and the salt can check it, so share a verification bundle deliberately.',
        source: '10.7',
      },
      {
        id: 'chain-providers',
        text: 'Block explorers and RPC providers can see the requests that are made to them.',
        source: '10.3, R-19.5 AC4',
      },
    ],
  },
  {
    id: 'files',
    heading: 'Backups and verification bundles',
    statements: [
      {
        id: 'files-backup',
        text: 'A backup file holds one world with its scenarios, results, reports, layout and provenance records, including their payloads and salts. A backup is not encrypted. Keep it somewhere you trust.',
        source: '11.1, 12.2',
      },
      {
        id: 'files-bundle',
        text: 'A verification bundle holds the full record of one event and its salt. Anyone who has the bundle can read the record.',
        source: '10.7, 12.2',
      },
      {
        id: 'files-kept',
        text: 'Backups and bundles you download belong to you. Data World cannot change or delete them afterwards, so they remain whatever you later do with your data or your account in Data World.',
        source: '12.9',
      },
    ],
  },
  {
    id: 'security',
    heading: 'How your data is protected, and its limits',
    statements: [
      {
        id: 'security-transit',
        text: 'Data travels over HTTPS.',
        source: '12.5',
      },
      {
        id: 'security-users',
        text: 'Authentication, row-level security and private storage rules separate your data from other users of Data World.',
        source: '12.1, 12.7',
      },
      {
        id: 'security-limits',
        text: 'Data World does not provide end-to-end encryption. Supabase, the hosting services and authorized project administrators can access the data that is stored. This includes provenance payloads and salts.',
        source: '12.1, 12.5, 12.7, D4',
      },
    ],
  },
  {
    id: 'providers',
    heading: 'Email, providers and tracking',
    statements: [
      {
        id: 'providers-email',
        text: 'Verification and recovery emails are sent through a Gmail account that the administrator runs, so Google sees the recipient address and the content of the message, including codes and links.',
        source: '3.5.2',
      },
      {
        id: 'providers-logs',
        text: 'The hosting provider, Supabase and RPC providers may record IP addresses in their logs.',
        source: '12.5, 10.3',
      },
      {
        id: 'providers-list',
        text: 'The services Data World relies on are Supabase, Vercel, a Base Sepolia RPC endpoint, Google for the verification emails, and the wallet you choose.',
        source: 'R-19.4 AC3',
      },
      {
        id: 'providers-tracking',
        text: 'Data World has no analytics, advertising or tracking code, and it loads no third-party scripts.',
        source: '12.1, 12.5, R-19.2 AC1',
      },
      {
        id: 'providers-wallet',
        text: 'Your wallet is separate from your account. Data World never asks for a private key or a seed phrase.',
        source: '12.3',
      },
    ],
  },
  {
    id: 'deletion',
    heading: 'Deleting data and removing your account',
    statements: [
      {
        id: 'deletion-data',
        text: 'Inside the app you can delete a world, a scenario, a report, a provenance record or a kept file. Delete all my data removes everything stored in your account: stored files first, then the database records.',
        source: '12.9, R-19.6',
      },
      {
        id: 'deletion-account-unaffected',
        text: NOTICE_ACCOUNT_UNAFFECTED,
        source: '12.9, R-19.8 AC3',
      },
      {
        id: 'deletion-chain',
        text: NOTICE_ON_CHAIN,
        source: '10.1, R-19.6 AC4',
      },
      {
        id: 'deletion-local',
        text: 'Clear local data, under Data and Storage in Account, removes the data this browser keeps for your account. It does not change what is stored in Supabase.',
        source: '12.9, R-19.8 AC4',
      },
      {
        id: 'removal-notice',
        text: NOTICE_ACCOUNT_REMOVAL,
        source: '12.9, R-19.8 AC4',
      },
      {
        id: 'removal-process',
        text: 'After you have run Delete all my data, the administrator takes your account out of Supabase Authentication in the Supabase dashboard or with the admin tools. That also removes any rows that still belong to you. The administrator then checks storage for leftover files, removes them, and confirms to you that it is done.',
        source: '12.9, R-19.8 AC5',
      },
      {
        id: 'removal-remaining',
        text: 'After the account is removed, anchors on the chain, backups and bundles you hold, and copies in browsers remain. Use Clear local data in each browser you used to remove the copies there.',
        source: '12.9, R-19.8 AC4',
      },
    ],
  },
];
