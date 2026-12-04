# Deploying ProvenanceRegistry to Base Sepolia

This is normally a user-run procedure, and the default rule is that the assistant never receives, stores, logs or commits a private key, mnemonic, keystore password or other secret (R-11.2 AC1). What you send back after deploying is the **contract address** and the **deployment transaction hash**, both public.

**Deviation (owner decision, December 2026, design 16 item 15):** for the Base Sepolia deployment recorded at the end of this document, the owner chose to hand a testnet-only key to the assistant, which deployed with the env-var route. The key was kept only in the gitignored `contracts/.env`, was never printed, logged or committed, and the file was deleted after use. That key must be treated as exposed and never hold real funds. Any future deployment follows the user-run procedure below.

Everything below runs in `contracts/` on Node 22. The workspace pins Hardhat 3.24.0, Hardhat Ignition 3.1.10 and Solidity 0.8.34 (EVM target `cancun`, optimizer 200 runs). See `design.md` section 10.2 for the verified facts and sources.

## Network facts (Base documentation)

| Item                       | Value                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------- |
| Chain id                   | 84532                                                                                              |
| Public RPC (rate limited)  | `https://sepolia.base.org`                                                                         |
| Explorer                   | `https://sepolia.basescan.org`                                                                     |
| Faucets (test ETH is free) | Listed on [Get Funds](https://docs.base.org/get-started/get-funds), under "Testnet (Base Sepolia)" |

Deployment costs well under 0.001 test ETH (the contract creation uses about 167,000 gas). Use a dedicated account that exists only for this testnet.

## 1. Prepare

```bash
cd contracts
npm ci
npm run build          # compiles and writes artifacts/
npm test               # all tests must pass before you deploy
```

If your shell cannot write to `~/.config`, set `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` to a writable directory first. Hardhat stores the keystore and the downloaded compiler there.

## 2. Local dry run (no network, no key)

```bash
npx hardhat ignition deploy ignition/modules/ProvenanceRegistry.ts
```

This deploys to Hardhat's in-process simulated network and prints a throwaway address. Nothing is written to disk. It proves the module compiles and deploys.

## 3. Provide the two configuration variables

`hardhat.config.ts` defines the `baseSepolia` network (`type: 'http'`, `chainType: 'op'`, `chainId: 84532`). Its URL and account come from two Hardhat configuration variables, `BASE_SEPOLIA_RPC_URL` and `BASE_SEPOLIA_PRIVATE_KEY`. No value is stored in the repository. Hardhat checks `chainId` against the node, so a wrong RPC URL fails instead of deploying elsewhere.

Choose **one** route.

### Route A (recommended): encrypted Hardhat keystore

```bash
npx hardhat keystore set BASE_SEPOLIA_RPC_URL     # e.g. https://sepolia.base.org, or your provider URL
npx hardhat keystore set BASE_SEPOLIA_PRIVATE_KEY # the testnet-only key, 0x followed by 64 hex characters
npx hardhat keystore list                         # shows key names only
```

The first `set` asks you to create a keystore password. Values are stored encrypted in a file in your user config directory (`npx hardhat keystore path` prints it), outside the repository. Hardhat asks for the password when the values are needed. Do not use the `--dev` option: it writes an unencrypted development keystore.

### Route B: environment variables (testnet-only key)

Use this only with a key that has never held real funds.

```bash
cp .env.example .env     # .env is ignored by Git (see .gitignore); never commit it
# edit .env: fill BASE_SEPOLIA_RPC_URL and BASE_SEPOLIA_PRIVATE_KEY in your editor
set -a && . ./.env && set +a
```

Hardhat 3 does not load `.env` files by itself, so the `set -a` line exports them into the current shell only. Close the shell, and delete `.env`, when you are done. Do not type the key on the command line, because that stores it in your shell history.

### Route C: hardware wallet

Hardhat Ignition supports Ledger through a separate plugin, [Ignition with Ledger](https://hardhat.org/ignition/docs/guides/ledger). That route needs a config change and is not set up here. Ask first if you want it.

## 4. Fund the account

Send Base Sepolia test ETH to the deploying account from a faucet listed on [Get Funds](https://docs.base.org/get-started/get-funds). Faucets rate-limit claims, usually to one per 24 hours.

## 5. Deploy

```bash
npx hardhat ignition deploy ignition/modules/ProvenanceRegistry.ts --network baseSepolia
```

Ignition prints `ProvenanceRegistry#ProvenanceRegistry - 0x...`. It also writes `ignition/deployments/chain-84532/` (journal and `deployed_addresses.json`). That folder holds no secret, is ignored by Git, and lets Ignition resume an interrupted deployment. Running the same command again does not deploy a second copy.

Find the deployment transaction hash in `ignition/deployments/chain-84532/journal.jsonl` (the `TRANSACTION_SEND` entry for `ProvenanceRegistry#ProvenanceRegistry`, field `transaction.hash`) or on the explorer page of the contract address (the "Contract Creator" transaction). The contract is immutable. A mistake means a new deployment at a new address.

## 6. Send back the two public values

- the contract address, and
- the deployment transaction hash.

Nothing else. The assistant then runs the verification script below against Base Sepolia (R-11.2 AC3).

## 7. Read-only verification (anyone can run it)

```bash
npm run verify-deployment -- \
  --address 0xCONTRACT_ADDRESS \
  --tx 0xDEPLOYMENT_TX_HASH \
  --rpc-url https://sepolia.base.org
```

An RPC URL that contains an API key is saved in your shell history when you type it on the command line. Keep the URL in an environment variable and pass `--rpc-url "$BASE_SEPOLIA_RPC_URL"`: the shell expands the variable, and history stores only the variable name. Set the variable from a password manager or a file that is not in history (for example `read -rs BASE_SEPOLIA_RPC_URL && export BASE_SEPOLIA_RPC_URL`).

Options: `--rpc-url` (default `https://sepolia.base.org`), `--expected-chain-id` (default 84532; only change it for local tests). It needs no key and sends no transaction. It prints one JSON document and exits 0 when every check passes, 1 when a check fails, 2 on bad arguments or a missing artifact (run `npm run build` first). The report prints the RPC host name only, never the full URL, because provider URLs can contain a key.

Checks, in order:

1. the address and the transaction hash are well formed;
2. the RPC reports the expected chain id (84532);
3. the transaction exists and is a contract creation (no recipient);
4. the transaction input starts with the compiled creation code;
5. the receipt status is `success`;
6. `receipt.transactionHash` equals the given transaction hash;
7. `receipt.contractAddress` equals the given address;
8. the address has non-empty code;
9. the runtime code equals the compiled artifact's `deployedBytecode`.

How the bytecode comparison treats differences: the compiler appends a CBOR metadata trailer (source hash, compiler version) to the code. The script locates it from its length suffix and ignores it on both sides, so a rebuild on another machine with the same source and settings still matches. Everything before the trailer must be byte-identical. If the trailers differ the report says so (`metadataIdentical: false`). Immutable values, which the compiler patches into runtime code, would also be zeroed on both sides using the artifact's `immutableReferences`. This contract has none. Contracts that need unlinked libraries are rejected.

When every check passes, `deployment` in the output holds the values that may be copied into `deployments/base-sepolia.json` (address, transaction hash, block, deployer, compiler version and settings, date). Those fields come from the chain and the build record, not from typing.

## What a CI job for `contracts/` needs

CI is not changed by this procedure. A job would need:

- Node 22 (`.nvmrc`), `cd contracts && npm ci`.
- Network access to `binaries.soliditylang.org`, because Hardhat downloads solc 0.8.34 on first use. Cache the Hardhat compiler cache directory (`~/.cache/hardhat-nodejs`) keyed on `contracts/package-lock.json` and the Solidity version.
- `npm run typecheck` (builds, then runs `tsc`), `npm test` and `npm run check-abi` (fails when `src/adapters/chain/registryAbi.ts` is out of date).
- Optionally Slither: Python 3.11, `pip install slither-analyzer==0.11.6`, then the command in `docs/contract-static-analysis.md`.
- No secrets. Tests use only Hardhat's simulated network. The job must not define `BASE_SEPOLIA_*` variables and never deploys.
- The root checks (`npm run typecheck`, `lint`, `format:check`, `check:security`) already ignore `contracts/` for TypeScript and lint. The secret scan still reads tracked files in `contracts/`.

## Troubleshooting

- `HHE7: Configuration Variable ... not found`: the variable is neither in the keystore nor in the environment (step 3).
- A chain id mismatch error from Hardhat: the RPC URL does not point at Base Sepolia.
- `insufficient funds`: the account has no test ETH (step 4).
- Public RPC rate limits: use a provider URL for `BASE_SEPOLIA_RPC_URL` if `https://sepolia.base.org` throttles you.

## Frontend configuration (P11.5)

The app reads two public build variables (`src/adapters/chain/config.ts`). Both are shipped to
every browser, so neither may hold a secret.

| Variable                | Required | Meaning                                                                                                        |
| ----------------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `VITE_REGISTRY_ADDRESS` | yes      | Deployed `ProvenanceRegistry` address (lower case, or a valid checksum). No default.                           |
| `VITE_BASE_RPC_URL`     | no       | Base Sepolia RPC. Defaults to `https://sepolia.base.org`. HTTPS, no credentials (`http` only for `localhost`). |

When the address is unset or malformed, anchoring and on-chain verification are disabled and the
UI shows the text from `anchoringAvailability`. Reads use viem's HTTP transport with a 10 s
timeout and one retry. The CSP `connect-src` must list the RPC host (design 12.5).

## Base Sepolia deployment (4 December 2026)

Deployed with the env-var route and a testnet-only key, which was deleted from the workspace after use.

| Item                                   | Value                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract                               | [`0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860`](https://sepolia.basescan.org/address/0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860)                                                                                                                                                                                                                                                                                |
| Deployment transaction                 | [`0xab5f63fd…b55e`](https://sepolia.basescan.org/tx/0xab5f63fd8f5d72fba257576ee146cb88e35040c06ba363c9714fbb6ce4e3b55e) (block 67196712)                                                                                                                                                                                                                                                                       |
| Deployer                               | `0x587fd5378D1133D1Ac8237a8B121Dd235F51CBEf`                                                                                                                                                                                                                                                                                                                                                                   |
| Verification script                    | all 11 checks pass, runtime bytecode identical to the artifact; output in `deployments/base-sepolia.json`                                                                                                                                                                                                                                                                                                      |
| Smoke test (`scripts/smoke-anchor.ts`) | anchor [`0x5087d8f3…9d69`](https://sepolia.basescan.org/tx/0x5087d8f3eaeb0a794cb67f425021e69d6f79a3832c1b4231b7d13437d2699d69) succeeded and read back with the block timestamp; duplicate [`0xfc8749b0…b64c`](https://sepolia.basescan.org/tx/0xfc8749b0a710d7d40f1a9a08a5d0fa7a29d229d26b3b146ec12698ae1db3b64c) reverted (`AlreadyAnchored` in simulation); output in `deployments/base-sepolia-smoke.json` |
| Source verification (optional, P10.6)  | [verified on Sourcify](https://sourcify.dev/server/repo-ui/84532/0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860). Blockscout answered 429 (rate limit) and can be retried with `npx hardhat verify blockscout --network baseSepolia 0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860`. Basescan needs an API key and was not used.                                                                                       |

To repeat the smoke test, load a testnet key as in section 3 (Route B) and run `node --experimental-strip-types scripts/smoke-anchor.ts --address 0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860`.
