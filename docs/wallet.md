# Wallet module (P11.6)

Code: `src/adapters/chain/{eip1193,walletDiscovery,walletSession}.ts`, store in
`src/state/wallet.ts`. Design 10.3, requirements R-9.1, R-9.2, R-9.5.

## Behaviour

- **Discovery** runs only when the user opens the picker (`store.discover()`). It listens for
  EIP-6963 `eip6963:announceProvider` for 300 ms after dispatching `eip6963:requestProvider`. If
  no wallet announced, `window.ethereum` is offered as one "Browser wallet" entry. Names are
  stripped of control and bidi characters and capped at 64 characters. Icons are kept only when
  they are `data:image/...` URIs.
- **Connect** sends `eth_requestAccounts` and `eth_chainId`, nothing else. States:
  `disconnected | connecting | connected | wrong_network`. Only chain 84532 is `connected`.
- **Switch network** (`ensureBaseSepolia`) sends `wallet_switchEthereumChain` and, on error 4902
  (also when nested in `data.originalError`), `wallet_addEthereumChain` with the public RPC
  `https://sepolia.base.org` (not the app's configured RPC URL, which may carry a key). It reads
  `eth_chainId` again afterwards, so a wallet that claims success but stays on another chain is
  reported as `switch_failed`.
- **Listeners**: `accountsChanged` (an empty list disconnects), `chainChanged`, `disconnect`.
- **Reset** (`store.reset()`, called by `createProtectedStores().destroy()` on logout, expiry,
  recovery and user switch) is synchronous, removes the listeners, drops the provider and never
  calls the wallet. A connect or switch still in flight when a reset happens is discarded.
- **State is memory only.** Reloading returns to `disconnected`. No address is written to
  localStorage, IndexedDB, cookies, a repository or a request (`src/state/wallet.test.tsx`
  checks runtime calls and the module sources). The provider object stays in the controller and
  never enters the store or React state.
- **Independence**: the boundary rule `wallet-auth-independence` (`scripts/lib/boundaries.ts`)
  fails if a wallet module and an auth module import each other directly.

## `wallet_revokePermissions` support (R-9.1 AC5, marked VERIFY)

Checked against MetaMask's documentation (MIP-2): the method exists in the **MetaMask browser
extension** only, takes `[{ eth_accounts: {} }]` and returns `null`. It is not part of
EIP-1193 or EIP-6963, so other wallets may answer "method not found" (-32601) or "unsupported
method" (4200). `disconnect({ revokePermissions: true })` therefore always forgets the wallet
locally first, then tries the call and returns `revoked`, `unsupported` or `failed`. The UI
(P11.8) shows "the site may stay authorized until you revoke it in the wallet" for the last two.
Support is detected by trying, not by sniffing the wallet name. Not verified against a live
wallet in this task (P11.10 covers that).

## RPC trust limitation (design 12.3)

The app decides what happened on chain from its own public RPC endpoint (`createAnchorChain` in
`src/adapters/chain/anchorChain.ts`), not from the wallet: receipts, the contract code check, the
chain id and the `getAnchor` read all come from that one endpoint. The receipt read is bound to
the exact transaction hash, and the chain id and contract code are checked before every
submission, but the app has no second source. An RPC provider that returns false answers can make
a receipt or an anchor look present or absent, and the app cannot tell. The default endpoint is
`https://sepolia.base.org`. A different endpoint is a build-time choice (`VITE_BASE_RPC_URL`) and
needs its origin added to `connect-src` (see `docs/vercel.md`). A verification result is
therefore "what this endpoint reported at the time", and the on-screen wording states a point in
time and a block number for that reason. Anyone can repeat a check against another endpoint or a
block explorer with the values in a verification bundle.
