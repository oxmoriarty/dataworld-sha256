# Supabase Auth configuration checklist

## 1. Purpose and status

This checklist records how the Supabase project's Auth settings must be configured to match the
app (R-13.9, `design.md` 3.5 and 3.5.2). Dashboard Auth settings are not covered by SQL
migrations, so they are listed here and re-verified by a live test (P15.9).

**Status: not yet configured.** The owner performs P15.8 (configuration) and P15.9 (live
verification). SMTP is configured separately in P15.12. Until then the project may not exist and
every "Done / value recorded / date" cell below is blank.

This file holds placeholders only. Never write a real project URL, project reference, key,
address, App Password or password here. Placeholders used:

| Placeholder                 | Meaning                                                               |
| --------------------------- | --------------------------------------------------------------------- |
| `<production-origin>`       | Host of the default Vercel domain, for example `<project>.vercel.app` |
| `<project-ref>`             | Supabase project reference                                            |
| `<dev-port>`                | Local Vite dev server port                                            |
| `<dedicated-gmail-address>` | Dedicated Gmail sender (P15.12)                                       |

## 2. Prerequisites

- A Supabase project exists and is active (`docs/p16-5-runbook.md` section 2.2).
- The owner can open the Dashboard for that project.
- The default Vercel domain is known (`https://<production-origin>`).
- The local dev port is known (`<dev-port>`).
- Secrets go only in the owner's own environment (shell or password manager), never in this file,
  the repository, Vercel variables or chat.

## 3. Settings checklist (P15.8)

"Confirmed" means the Supabase documentation page named in the last column was read. "Unconfirmed"
means the Dashboard location or wording was not confirmed. Look for the setting by name.

| Setting                    | Expected value                                                       | Dashboard location                        | Status of the instruction                                                                        | Done / value recorded / date |
| -------------------------- | -------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------- |
| Email provider             | On                                                                   | Authentication, Sign In / Providers       | Confirmed ([General configuration](https://supabase.com/docs/guides/auth/general-configuration)) |                              |
| Confirm email              | On                                                                   | Email provider settings                   | Confirmed (General configuration)                                                                |                              |
| Minimum password length    | At least 8                                                           | Authentication settings                   | **Unconfirmed** location                                                                         |                              |
| Confirmation template      | Neutral text with `{{ .Token }}` (section 4)                         | Authentication, Email Templates           | Page exists (General configuration)                                                              |                              |
| Recovery template          | Neutral text, link to the app (section 4)                            | Authentication, Email Templates           | Page exists (General configuration)                                                              |                              |
| Site URL                   | `https://<production-origin>`                                        | Authentication, URL Configuration         | Confirmed ([Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls))                 |                              |
| Redirect allow-list        | Section 5                                                            | Authentication, URL Configuration         | Confirmed (Redirect URLs)                                                                        |                              |
| Custom SMTP                | Not part of P15.8. Configured in P15.12 (`design.md` 3.5.2)          | Authentication, SMTP                      | Page exists                                                                                      |                              |
| Auth email rate limit      | Read the live value (section 7)                                      | Authentication, Rate Limits               | Sources disagree                                                                                 |                              |
| Data API                   | Enabled                                                              | Integrations, Data API                    | Confirmed ([Securing your API](https://supabase.com/docs/guides/api/securing-your-api))          |                              |
| Publishable key            | Exists. Provide it to the app as `VITE_SUPABASE_PUBLISHABLE_KEY`     | Settings, API Keys, or the Connect dialog | Confirmed ([API keys](https://supabase.com/docs/guides/api/api-keys))                            |                              |
| Project URL                | `https://<project-ref>.supabase.co`, provided as `VITE_SUPABASE_URL` | Connect dialog                            | Confirmed form (API keys page)                                                                   |                              |
| Leaked-password protection | Not used (paid plans only, R-13.9 AC4)                               | Authentication settings                   | [VERIFY]                                                                                         |                              |

Related Dashboard settings not specific to Auth (Data API exposure, Storage limit, secret key for
the access-control suite) are in `docs/p16-5-runbook.md` section 2.3.

## 4. Email templates

Two templates only: confirmation and recovery. Keep both short and neutral (`design.md` 3.5.2):

- The confirmation template must contain `{{ .Token }}` (the 6-digit code) and one link to the
  app's verification page.
- The recovery template contains a link to the app's reset page. Recovery is link-only unless P15.9
  shows that a code works with the project's template.
- No full name or other user data, no tagline, no marketing, no mention of blockchain or app
  features, short subject.
- No wording that reveals whether an account exists. Registration and recovery show the same
  outcome for new and existing addresses (R-13.1 AC7, R-13.7 AC1).

Illustrative confirmation body (from `design.md` 3.5.2; the owner pastes the final text into the
Dashboard and records it here):

```text
Subject: Your verification code

Your verification code is {{ .Token }}. It expires soon.
If you did not ask for this, ignore this email.
```

| Template     | Contains `{{ .Token }}` | Neutral, no account hints | Pasted / date |
| ------------ | ----------------------- | ------------------------- | ------------- |
| Confirmation | Required                |                           |               |
| Recovery     | Not required            |                           |               |

## 5. Redirect URLs

The app builds its email links from the browser origin (`defaultAuthRedirects` in
`src/adapters/cloud/auth/SupabaseAuthService.ts`):

| Purpose             | Path              |
| ------------------- | ----------------- |
| Signup confirmation | `/verify-email`   |
| Password recovery   | `/reset-password` |

| Entry                  | Value                                                                                    | Done / value recorded / date |
| ---------------------- | ---------------------------------------------------------------------------------------- | ---------------------------- |
| Site URL               | `https://<production-origin>`                                                            |                              |
| Allow-list, production | `https://<production-origin>/verify-email`, `https://<production-origin>/reset-password` |                              |
| Allow-list, local dev  | `http://localhost:<dev-port>/verify-email`, `http://localhost:<dev-port>/reset-password` |                              |

Prefer exact paths. Wildcards (`/**`) are accepted by Supabase but widen the list. Do not add
preview-deployment wildcards without review (`design.md` 12.1, "Redirect abuse"). If a wildcard is
used, record why.

## 6. Keys

- The app reads only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`
  (`src/adapters/cloud/supabaseConfig.ts`). Set them in the owner's local environment and in
  Vercel project variables.
- The publishable key is public by design. Row Level Security protects the data.
- The secret key is never `VITE_`-prefixed and never goes in the app, Vercel variables, CI or the
  repository. It is used only by the access-control suite on the owner machine.

## 7. Rate limits

Supabase's Rate limits page says 2 emails per hour with the built-in provider. `design.md` 3.5.2
says a default of 30 per hour applies. These conflict. Read the value in the Dashboard (Authentication,
Rate Limits) and record it here. Review it again after SMTP is configured in P15.12.

| Item                                        | Value read | Date |
| ------------------------------------------- | ---------- | ---- |
| Email rate limit before custom SMTP         |            |      |
| Email rate limit after custom SMTP (P15.12) |            |      |

Before custom SMTP, the built-in sender sends only a few messages per hour and only to project
team members (R-13.9 AC3, [VERIFY]).

## 8. Live verification results (P15.9)

Use the owner's own team-member address only until SMTP is configured. Record observations, not
guarantees. Do not record addresses or codes.

| Check                                         | Expected                                                      | Result | Date |
| --------------------------------------------- | ------------------------------------------------------------- | ------ | ---- |
| Register                                      | "Check your email" shown                                      |        |      |
| Verify by code                                | Code accepted; session or "Verified" message                  |        |      |
| Login                                         | Email and password sign-in succeeds                           |        |      |
| Logout                                        | Local sign-out ends the session                               |        |      |
| Wrong password                                | One generic failure message                                   |        |      |
| Unverified login refused                      | Refused, verification path shown                              |        |      |
| Duplicate registration outcome                | Same outcome as a new address (obfuscated success)            |        |      |
| Password length limits (minimum and maximum)  | Minimum as configured; maximum observed                       |        |      |
| Recovery link                                 | Link lands on `/reset-password`, recovery form shown          |        |      |
| Recovery code (if supported)                  | `verifyOtp` with type `recovery` works, or link-only recorded |        |      |
| Sign out others                               | Other sessions are revoked after password reset               |        |      |
| Session refresh                               | Refresh works; behaviour with a paused project noted          |        |      |
| Expiry of verification code and recovery link | Observed lifetimes                                            |        |      |

## 9. [VERIFY] items to resolve

Carried from `design.md` 1.3. Record the answer in the results column, then update the spec.

| Item                                                                                                                          | Resolved in   | Result |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------- | ------ |
| Signup OTP type the live server accepts (`email` or `signup`) and that `resend` issues a new code                             | P15.9         |        |
| Recovery is link-only, or the template delivers a code accepted as type `recovery`                                            | P15.9, P15.14 |        |
| Implicit flow (URL fragment) in the real emailed link, `detectSessionInUrl` handling on `/verify-email` and `/reset-password` | P15.8, P15.9  |        |
| Maximum password length (provisionally 72 characters, secondary source) and the minimum-length setting                        | P15.9         |        |
| Duplicate registration returns an obfuscated success                                                                          | P15.9         |        |
| Expiry of verification codes and recovery links                                                                               | P15.9         |        |
| Offline and paused-project session behaviour against a real project                                                           | P15.9         |        |
| Redirect allow-list matches the emailed links                                                                                 | P15.8, P15.9  |        |
| Built-in sender limits and team-member restriction (R-13.9 AC3); leaked-password protection is paid (AC4)                     | P15.8         |        |
| Email rate limit conflict (section 7)                                                                                         | P15.8         |        |

Any difference from the design is fed back into the spec (`design.md`, `requirements.md`).
