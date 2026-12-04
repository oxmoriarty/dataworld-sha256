# Privacy notice: statements and their sources (P14.2, R-19.5)

The public page `/privacy` (`src/app/public/Privacy.tsx`) renders the content in
`src/app/public/privacyNotice.ts`. Each statement there has an id and a design source. This file
repeats them, and `src/app/public/Privacy.test.tsx` fails when the two differ. A statement with no
source in `.kiro/specs/data-world/design.md` is removed (R-19.5 AC9).

Source numbers are sections of `design.md` (12.7 is the notice table) or requirement ids.

The page is linked from the registration page, from the footer of every page and from Account.

## Wording rules

- No sentence claims end-to-end encryption, or that administrators or hosts cannot read stored data.
- Deleting application data and removing the account are kept apart. The three sentences shared with
  the deletion controls (`deletion-account-unaffected`, `deletion-chain`, `removal-notice`) are
  identical to `ACCOUNT_UNAFFECTED`, `ON_CHAIN_NOTICE` and `ACCOUNT_REMOVAL_NOTICE` in
  `src/services/storage/deletionWording.ts`, and a test checks that.
- The page shows no application data and has no control.

## Sentences that describe the target behaviour (sync)

Cloud mode is always on and sync stage 3 is active (design 16.1): every world is kept on the device
and synced to Supabase, with changes waiting in an outbox. The rows marked "Depends on sync" below
rest on that behaviour (the device copy and the logout choices). Re-check them whenever sync
changes.

- `device-copy`
- `logout-default`
- `logout-unsynced`
- `logout-offline`

## Open item

No administrator contact is published yet (OT-5), so the notice says "contact the administrator"
without an address. Account shows the contact through `ADMIN_CONTACT`
(`src/services/support/adminContact.ts`, a marked placeholder). Add it to `removal-process` once the
owner supplies it. See [support-and-account-removal.md](support-and-account-removal.md).

## Statements

### What is stored in Supabase

| Id                    | Statement                                                                                                                                                              | Design source | Depends on sync |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------- |
| `supabase-account`    | Supabase Auth holds your email address and a password hash. Your full name is kept in the user metadata of your account. There is no separate profile table.           | 3.5, 4.2      | No              |
| `supabase-data`       | Your worlds, with their entities, relationships, layouts, scenarios, results and reports, are saved in Supabase.                                                       | 4.2, 16.1     | No              |
| `supabase-provenance` | Provenance records are saved in Supabase together with their canonical payload and their salt. You can read them. Authorized project administrators can read them too. | 4.2, 12.1     | No              |
| `supabase-files`      | If you choose to keep original CSV files or cloud backups, they are stored in private storage buckets.                                                                 | 4.4           | No              |

### What is stored on this device

| Id                      | Statement                                                                                                                                                                                                                                                                                                                                                                                              | Design source               | Depends on sync |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- | --------------- |
| `device-session`        | Your login session is kept in browser storage.                                                                                                                                                                                                                                                                                                                                                         | 3.5.1                       | No              |
| `device-copy`           | Data World keeps a copy of your worlds on this device, in an IndexedDB database for your user, and syncs it with Supabase. Each sync downloads all of your worlds, scenarios, layouts and provenance records, including the salts of provenance records, whether or not you have opened them on this device. The copy also holds changes that are waiting to be sent and imports that are in progress. | 5.1, 5.8, 16.1              | Depends on sync |
| `device-unencrypted`    | The copy on this device is not end-to-end encrypted. Sealing it and removing it at logout keep it from other Data World users of the same browser. They do not keep it from someone who can use your browser profile or its developer tools.                                                                                                                                                           | 3.5.1, 5.1, 5.8, R-16.5 AC3 | No              |
| `device-service-worker` | The service worker stores static application files so the public pages can load again without a connection. It holds no private data and does not store requests to Supabase or to the RPC host.                                                                                                                                                                                                       | 5.7                         | No              |
| `device-public-assets`  | The application code and the synthetic sample CSV files are public. Anyone with the web address can download them. They contain no user data.                                                                                                                                                                                                                                                          | 12.6, 12.8                  | No              |

### What happens when you log out

| Id                | Statement                                                                                                                                        | Design source   | Depends on sync |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | --------------- |
| `logout-default`  | When you log out, the copy of your data on this device is removed by default. You can choose to keep it, sealed, instead.                        | 5.8             | Depends on sync |
| `logout-unsynced` | If some changes have not been synced yet, you are asked first. You can export a backup, log out anyway, or cancel.                               | 5.8             | Depends on sync |
| `logout-offline`  | If the cloud cannot be reached, keeping the sealed copy is the default choice, because a removed copy cannot be rebuilt until the cloud is back. | 5.8, R-16.5 AC5 | Depends on sync |

### What is written to Base Sepolia

| Id                | Statement                                                                                                                                                                                                                                                          | Design source    | Depends on sync |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | --------------- |
| `chain-written`   | Only the 32-byte event hash is written, together with what every transaction records: the address of the wallet that sent it, the contract address, the transaction hash and the block time. Nothing else from the record, the dataset or your account is written. | 10.1, 10.4       | No              |
| `chain-public`    | Chain data is public and permanent. It cannot be deleted or changed by Data World or by anyone else. Anyone can see the wallet address and the time of each anchor.                                                                                                | 10.1, 10.7       | No              |
| `chain-linkable`  | Anyone can link anchors that were made from the same address. If that matters to you, use a dedicated wallet address for Data World.                                                                                                                               | 10.7             | No              |
| `chain-hash`      | A hash reveals nothing about the record by itself. Anyone who is given the payload and the salt can check it, so share a verification bundle deliberately.                                                                                                         | 10.7             | No              |
| `chain-providers` | Block explorers and RPC providers can see the requests that are made to them.                                                                                                                                                                                      | 10.3, R-19.5 AC4 | No              |

### Backups and verification bundles

| Id             | Statement                                                                                                                                                                                      | Design source | Depends on sync |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------- |
| `files-backup` | A backup file holds one world with its scenarios, results, reports, layout and provenance records, including their payloads and salts. A backup is not encrypted. Keep it somewhere you trust. | 11.1, 12.2    | No              |
| `files-bundle` | A verification bundle holds the full record of one event and its salt. Anyone who has the bundle can read the record.                                                                          | 10.7, 12.2    | No              |
| `files-kept`   | Backups and bundles you download belong to you. Data World cannot change or delete them afterwards, so they remain whatever you later do with your data or your account in Data World.         | 12.9          | No              |

### How your data is protected, and its limits

| Id                 | Statement                                                                                                                                                                                                | Design source        | Depends on sync |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------- |
| `security-transit` | Data travels over HTTPS.                                                                                                                                                                                 | 12.5                 | No              |
| `security-users`   | Authentication, row-level security and private storage rules separate your data from other users of Data World.                                                                                          | 12.1, 12.7           | No              |
| `security-limits`  | Data World does not provide end-to-end encryption. Supabase, the hosting services and authorized project administrators can access the data that is stored. This includes provenance payloads and salts. | 12.1, 12.5, 12.7, D4 | No              |

### Email, providers and tracking

| Id                   | Statement                                                                                                                                                                                      | Design source          | Depends on sync |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------- |
| `providers-email`    | Verification and recovery emails are sent through a Gmail account that the administrator runs, so Google sees the recipient address and the content of the message, including codes and links. | 3.5.2                  | No              |
| `providers-logs`     | The hosting provider, Supabase and RPC providers may record IP addresses in their logs.                                                                                                        | 12.5, 10.3             | No              |
| `providers-list`     | The services Data World relies on are Supabase, Vercel, a Base Sepolia RPC endpoint, Google for the verification emails, and the wallet you choose.                                            | R-19.4 AC3             | No              |
| `providers-tracking` | Data World has no analytics, advertising or tracking code, and it loads no third-party scripts.                                                                                                | 12.1, 12.5, R-19.2 AC1 | No              |
| `providers-wallet`   | Your wallet is separate from your account. Data World never asks for a private key or a seed phrase.                                                                                           | 12.3                   | No              |

### Deleting data and removing your account

| Id                            | Statement                                                                                                                                                                                                                                                                                                                       | Design source    | Depends on sync |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------- |
| `deletion-data`               | Inside the app you can delete a world, a scenario, a report, a provenance record or a kept file. Delete all my data removes everything stored in your account: stored files first, then the database records.                                                                                                                   | 12.9, R-19.6     | No              |
| `deletion-account-unaffected` | Your account is unaffected. Only application data is deleted.                                                                                                                                                                                                                                                                   | 12.9, R-19.8 AC3 | No              |
| `deletion-chain`              | Anchors already recorded on Base Sepolia are public and permanent. They stay on the chain, and deleting a record does not remove them.                                                                                                                                                                                          | 10.1, R-19.6 AC4 | No              |
| `deletion-local`              | Clear local data, under Data and Storage in Account, removes the data this browser keeps for your account. It does not change what is stored in Supabase.                                                                                                                                                                       | 12.9, R-19.8 AC4 | No              |
| `removal-notice`              | Removing your account is handled by the administrator. Deleting your application data does not remove your account. Contact the administrator to have your account removed. Removing the account does not by itself remove Storage files, backups or bundles you hold, copies in browsers, or anchors on the chain.             | 12.9, R-19.8 AC4 | No              |
| `removal-process`             | After you have run Delete all my data, the administrator takes your account out of Supabase Authentication in the Supabase dashboard or with the admin tools. That also removes any rows that still belong to you. The administrator then checks storage for leftover files, removes them, and confirms to you that it is done. | 12.9, R-19.8 AC5 | No              |
| `removal-remaining`           | After the account is removed, anchors on the chain, backups and bundles you hold, and copies in browsers remain. Use Clear local data in each browser you used to remove the copies there.                                                                                                                                      | 12.9, R-19.8 AC4 | No              |
