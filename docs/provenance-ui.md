# Provenance UI (`/app/provenance`)

Creates, shows and exports provenance records. No wallet code is involved: nothing reads
`window.ethereum`, and anchoring is a later step.

## Creating a record

Three entry points open the same form: the Provenance page itself, "Create provenance record from
this report" on Reports (`?new=scenario_report`) and "Create provenance record for this entity" in the
Explorer inspector (`?new=entity_state_change&entity=<key>`). The inspector opens the form with the
key filled in; the user states the previous and new state and an optional note, then presses
"Create record". The query only prefills the form.

`services/provenance/createRecord.ts` recomputes the dataset hash from the loaded world, refuses a
world whose stored hash differs, builds the payload with `core/events`, and saves through
`ProvenanceRepository.appendEvent`. Keccak-256 and the random source come from
`adapters/chain/keccak` (viem), which is imported on the first "Create record" click, so viem is not
in the Provenance route chunk or the entry chunk.

## Where a record was saved

`ProtectedStores.provenanceStorage` says which repository holds records, and the page words a save to
match: `device-sync` (every real build, sync stage 3): "Saved on this device, will sync to your
account."; `cloud` (write-through stores used in unit tests): "Saved to your account."; `device`
(IndexedDB, never sent): "Saved on this device. It is not in your account or the cloud."; `session`
(no storage): "Kept for this session only." "Saved to your account" is used only where the cloud
confirmed the write before the call returned. A record saved on this device goes through the outbox
(`event.insert`, `tx.insert`, `tx.update_receipt`, `verification.insert`, `event.delete`). A world
that exists only in this session (the sample) cannot get records, because the cloud has no such
world.

## Bundle export

`services/provenance/exportBundle.ts` builds a v1 bundle with `buildVerificationBundle`. The format
requires a contract and submitter address, which only a transaction fact has, so export is disabled
with a reason for a record that has no transaction. The latest transaction decides contract and
submitter; transactions with the same two are listed. The export button first shows what the bundle
reveals (private salt and the full payload), then downloads.
