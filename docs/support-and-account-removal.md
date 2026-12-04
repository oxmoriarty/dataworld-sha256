# Support and account removal

This page is for users who ask "how do I get my account removed?" and for the administrator who
handles the request. It follows `design.md` 12.9 and R-19.8. The in-app text is in
`src/services/storage/deletionWording.ts` (`ACCOUNT_REMOVAL_NOTICE`, `ACCOUNT_REMOVAL_HOW_TO`) and
is shown under "Account removal" in Account and in the [privacy notice](privacy-notice.md).

**Status: the procedure has not been exercised yet.** The owner runs it once on a throwaway
account and corrects this page to match what actually happens, including the Storage clean-up step
(step 3). See `docs/pending-live-checks.md`, section P14.7.

## Two different things

|                    | Delete all my data                                                                                                             | Account removal                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Who does it        | The user, in Account, Data and Storage, by typing a phrase                                                                     | The administrator only                                                      |
| What it removes    | Worlds, scenarios, results, reports, layouts, provenance records, kept original files and backups stored in the user's account | The sign-in account (email, password hash, name) in Supabase Authentication |
| What stays         | The account. The user can sign in again.                                                                                       | Anything outside the account, see "What remains" below                      |
| Control in the app | Yes                                                                                                                            | None. The app has no account deletion control, call or function.            |

Deleting application data never removes the account, and removing the account is not something the
app offers. Every deletion control says so ("Your account is unaffected. Only application data is
deleted."). A repository test (`scripts/account-deletion.repo.test.ts`) fails if the app gains
anything that could delete an account.

## How to reach the administrator

The contact is `ADMIN_CONTACT` in `src/services/support/adminContact.ts`. **It is a placeholder
today** ("the project administrator (contact to be added)"). The owner supplies the real text
(task P14.7, open item OT-5); nothing else is invented. When it is set, replace the placeholder in
that one file and in the line above.

## What the user does

1. Run **Delete all my data** in Account, Data and Storage. This removes stored files first, then
   the database rows. If it reports leftovers, run **Check stored files** and repeat.
2. Contact the administrator (see above) from the email address registered with the account and ask
   for the account to be removed. No password or key is needed or should be sent.
3. Use **Clear local data** in each browser used for the account (copies on a device are not
   changed by the steps above).

## Administrator procedure (design 12.9)

Do this only for a request from the registered email address. No Edge Function, Cloud Function or
database function is involved.

1. Confirm the user ran "Delete all my data". Ask them to, if not. Removing the account first also
   removes their rows by cascade, but the stored files below are not removed by it.
2. Remove the user in the Supabase dashboard, under Authentication, Users, or with the Auth admin API
   from your own protected environment using the secret key. The secret key is never stored in the
   repository, in Vercel or in CI. The foreign keys on `user_id` remove any remaining user-owned
   rows, including provenance records, which carry `user_id`.
3. Check Storage for leftover objects under `<user_id>/` in the `source-csv` and `backups`
   buckets. Remove them through the dashboard
   or the Storage API. Never remove them with SQL on `storage.objects`: SQL deletes the row and
   leaves the file on disk, and it keeps counting toward storage use.
4. Confirm to the user that the account is removed, and remind them of the list below.

## What remains after removal

- Anchors on Base Sepolia. They are public and permanent and cannot be deleted by anyone.
- Backups and verification bundles the user downloaded, which hold payloads and salts.
- Copies in browsers (the per-user cache). "Clear local data" removes them one browser at a time.
- Email logs at Google (verification and recovery emails go through the administrator's Gmail
  account) and provider logs at the hosting, Supabase and RPC providers.

## What the app does not do

No recovery of a lost email address, no self-service closing of the account, and no promise about how
fast a request is answered.
