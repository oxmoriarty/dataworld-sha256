/**
 * The transactions of one record (R-8.8): network and chain id, contract address, transaction
 * hash, current receipt state, block number once confirmed, and Basescan links. Every value is a
 * stored fact; a hash is shown only because the wallet returned it or an on-chain log named it.
 */
import type { AnchorTx } from '../../../core/model/types';
import { PendingSyncLabel } from '../../PendingSyncLabel';
import { CopyButton } from '../../wallet/CopyButton';
import { ExplorerLink } from '../../wallet/ExplorerLink';
import {
  explorerAddressUrl,
  explorerTxUrl,
  NETWORK_LABEL,
  shortAddress,
} from '../../wallet/walletText';
import { DROPPED_TEXT, PENDING_TEXT, REVERTED_TEXT } from './anchorWording';

function receiptText(tx: AnchorTx): string {
  switch (tx.receipt) {
    case 'pending':
      return PENDING_TEXT;
    case 'success':
      return `Confirmed in block ${tx.blockNumber ?? 'unknown'}.`;
    case 'reverted':
      return REVERTED_TEXT;
    case 'dropped':
      return DROPPED_TEXT;
  }
}

export function TransactionList({ transactions }: { transactions: readonly AnchorTx[] }) {
  if (transactions.length === 0) return null;
  return (
    <ul className="space-y-2" data-testid="transactions" aria-label="Transactions">
      {transactions.map((tx) => (
        <li
          key={tx.id}
          className="space-y-1 rounded-md border border-border p-3 text-sm"
          data-testid="transaction"
          data-receipt={tx.receipt}
        >
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span>{receiptText(tx)}</span>
            <PendingSyncLabel id={tx.id} />
          </p>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="font-medium">Network</dt>
            <dd>{NETWORK_LABEL}</dd>
            <dt className="font-medium">Contract</dt>
            <dd className="break-all">
              <ExplorerLink href={explorerAddressUrl(tx.contract)}>{tx.contract}</ExplorerLink>
            </dd>
            <dt className="font-medium">Submitted by</dt>
            <dd title={tx.submitter}>{shortAddress(tx.submitter)}</dd>
            <dt className="font-medium">Transaction hash</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span className="break-all font-mono" data-testid="tx-hash">
                {tx.txHash}
              </span>
              <CopyButton value={tx.txHash} label="Copy transaction hash" />
            </dd>
            {tx.blockNumber !== undefined && (
              <>
                <dt className="font-medium">Block</dt>
                <dd>{tx.blockNumber}</dd>
              </>
            )}
          </dl>
          <p>
            <ExplorerLink href={explorerTxUrl(tx.txHash)}>View on Basescan</ExplorerLink>
          </p>
        </li>
      ))}
    </ul>
  );
}
