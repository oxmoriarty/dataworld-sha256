# ProvenanceRegistry static analysis (R-11.1 AC4)

Contract: `contracts/contracts/ProvenanceRegistry.sol` (solc 0.8.34, optimizer 200 runs, EVM `cancun`).

## Tool and version

- Slither **0.11.6** (`slither-analyzer==0.11.6`), with `crytic-compile` 0.4.2 and `solc-select` 1.2.0 as installed by pip. 102 detectors ran.
- Compiler passed to Slither: the same solc 0.8.34 native binary that Hardhat downloads for the build (`--solc`), with the settings from `contracts/hardhat.config.ts`.
- Installed in a throwaway Python 3.11 virtual environment outside version control. Slither does not read Hardhat 3 projects directly, so it is pointed at the single source file.

## Command

```bash
python3 -m venv venv && venv/bin/pip install slither-analyzer==0.11.6
venv/bin/slither contracts/contracts/ProvenanceRegistry.sol \
  --solc <path to solc 0.8.34> \
  --solc-args "--optimize --optimize-runs 200 --evm-version cancun"
```

`<path to solc 0.8.34>` is the binary in Hardhat's compiler cache (`hardhat-nodejs/compilers-v3/linux-amd64/` under the user cache directory), or any solc 0.8.34 binary.

## Result

```
INFO:Slither:contracts/contracts/ProvenanceRegistry.sol analyzed (1 contracts with 102 detectors), 0 result(s) found
```

`--print human-summary` reports 0 high, 0 medium, 0 low, 0 informational and 0 optimization issues, 21 source lines, 0 assembly lines.

| Severity      | Findings | Unresolved |
| ------------- | -------- | ---------- |
| High          | 0        | 0          |
| Medium        | 0        | 0          |
| Low           | 0        | 0          |
| Informational | 0        | 0          |

## Review notes (manual)

- **Surface.** Two external functions, `anchor` and `getAnchor` (view). No owner, admin, pause, upgrade path, `payable` function, `receive`, `fallback`, `selfdestruct`, `delegatecall`, assembly or external call. The contract therefore has no reentrancy surface and cannot hold ETH: every function is non-payable and there is no receive or fallback, so value transfers revert (covered by tests).
- **Access control.** None needed. Entries are keyed by `msg.sender`, so no account can write or overwrite another account's entry. Another account anchoring the same hash first cannot block the honest submitter (front-run test).
- **Overwrite protection.** `anchor` reverts with `AlreadyAnchored` when the sender's entry is non-zero, so the first timestamp never changes. A stored timestamp of 0 means "not anchored"; `block.timestamp` is never 0 on a live chain, so a real anchor cannot be mistaken for unset.
- **Timestamp.** `uint64(block.timestamp)` is a safe narrowing for any realistic time (a uint64 of seconds lasts about 584 billion years). The value is only recorded and emitted. It is never used in a comparison or as randomness, which is what Slither's timestamp detector looks for. Block time on an L2 sequencer can differ from wall time by seconds, which the design already treats as the block's time, not a proof of earlier existence (R-10).
- **Zero hash.** Rejected with `ZeroHash`, so the unset marker and a real hash cannot collide on the value side.
- **Checks-effects-interactions.** Checks, then the storage write, then the event; there is no interaction.
- **Compiler.** Pinned exact version in the pragma (`pragma solidity 0.8.34;`) and in the Hardhat config. Checked arithmetic is the default in 0.8.x and the contract does no arithmetic.
- **Griefing and data.** A submitter can anchor any 32-byte value; the contract does not and cannot judge it. Anything anchored is public and permanent.
- **Gas.** `anchor` uses 45,783 gas on the simulated OP Stack network in the test suite (`npm run test:gas` in `contracts/`).
- **Mutation check.** During P9.3 each safety property was removed from the contract in turn (receive function, payable `anchor`, duplicate check, zero-hash check, per-sender keying) and the test suite failed each time.

## Dependency note (tooling only)

`npm audit` in `contracts/` reports a high advisory for `ws` (8.0.0 to 8.22.2, GHSA-37g9-w4hg-h9qr, memory exhaustion through unbounded automatic pong responses). It comes in through Hardhat 3 plugin dependencies (`ethers`, used by `ignition-core` and `hardhat-verify`) and affects development tooling that talks to a WebSocket server. It is not part of the contract and not part of the app bundle. The `npm audit fix --force` suggestion downgrades Hardhat Ignition to 0.15.x, so it was not applied. Revisit when the Hardhat 3 plugins publish a release that raises the `ws` range.

## Re-running

Re-run Slither and update this file whenever `ProvenanceRegistry.sol` or the compiler settings change.
