# Verification bundle and standalone verifier (P12.3)

Code: `src/core/verifier/bundle.ts` (format), `src/core/events/verify.ts` (pure checks),
`src/adapters/chain/verifyEvent.ts` (chain read), `src/app/protected/Verify.tsx` and
`src/app/protected/verify/` (page at `/app/verify`). Design 10.6 and 10.7, R-10.1 to R-10.3.

## Format v1

```
{ "format": "dataworld.verification-bundle", "version": 1, "eventType": "<type>",
  "canonicalJson": "<exact string that was hashed>", "salt": "0x..", "eventHash": "0x..",
  "chainId": 84532, "contract": "0x..", "submitter": "0x..",
  "transactions": [{ "txHash": "0x..", "blockNumber": "123" }], "instructions": "..." }
```

The importer accepts only this field set, with nothing extra at any level, so a Supabase id, user
id, name, email or world id has no place to go (R-10.3 AC3). Other rules:

- at most 1 MiB of UTF-8 (checked on `File.size` before reading, and again on the text);
- `salt`, `eventHash`, `txHash`: lower-case `0x` + 64 hex. `contract`, `submitter`: lower-case
  `0x` + 40 hex. `blockNumber`: decimal string, optional. At most 50 transactions;
- the file and `canonicalJson` are parsed with `parseJsonSafely` (no `__proto__` key, nesting
  at most 64, no recursion);
- `canonicalJson` is only required to be a JSON object. A modified payload is therefore accepted
  by the importer and ends in `mismatch` (R-10.3 AC1). The same holds for a modified `salt` and
  `eventType`, which are compared with the values inside the hashed record.

## What the page does

1. The user opens `/app/verify` (protected: an anonymous visit redirects to
   `/login?next=%2Fapp%2Fverify`), chooses a file and sees the values it claims.
2. Only after pressing "Check on Base Sepolia" does `verifyEvent` run: offline checks first
   (hash, salt, type, chain and contract against the app configuration), then `eth_chainId`,
   `eth_getCode`, `eth_blockNumber` and `eth_call getAnchor` pinned to that block.
3. The result is `match`, `mismatch`, `not_found` or `error` with a reason, always with the
   meaning text of R-10.2. The word "Verified" comes from `statusLabel` only
   (`verifyResultLabel` in `src/core/events/status.ts`).

The verifier makes no Supabase request. The guard for this is the import-boundary rule: the
verifier files may not import `src/adapters/cloud` or `@supabase/*` (boundary rule
`verifier-imports-cloud`, plus a reachability test in `scripts/boundaries.repo.test.ts`). Code that
cannot reach the Supabase client cannot call it. `e2e/verify-bundle.spec.ts` blocks every
Supabase-looking endpoint and asserts that none was requested. That check is not proof on its own:
it confirms the runtime behaviour in the e2e build only, for the endpoints and flows it exercises.

Transaction hashes listed in a bundle are not displayed: they are claims of the file, not values
read from a wallet, the RPC or the contract (R-8.7 AC8).

## Configuration

The contract is the configured `VITE_REGISTRY_ADDRESS`. A bundle that names another contract or
another chain is rejected (`contract_mismatch`, `chain_mismatch`). `verifyEvent` supports an
explicit `contractOverride`, reported in the result as `contractSource: 'override'`, but the page
offers no control for it yet. With no configured address the page says so and the check is
disabled.
