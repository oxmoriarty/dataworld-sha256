import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateAnchorTx } from '../model/validate';
import type { AnchorTx, Receipt, VerificationCheck } from '../model/types';
import {
  deriveStatus,
  previousCheckLabel,
  statusLabel,
  verifyResultLabel,
  type EventStatus,
  type TxStatus,
} from './status';

const hex = (n: number, len: number): `0x${string}` => `0x${n.toString(16).padStart(len, '0')}`;

function tx(n: number, receipt: Receipt, restored?: boolean): AnchorTx {
  return {
    id: `tx-${String(n)}`,
    txHash: hex(n + 1, 64),
    chainId: 84532,
    contract: hex(0xc0, 40),
    submitter: hex(0xa0, 40),
    submittedAt: 1000 + n,
    receipt,
    ...(receipt === 'pending' ? {} : { blockNumber: String(100 + n) }),
    ...(restored === undefined ? {} : { restored }),
  };
}

function check(
  n: number,
  result: VerificationCheck['result'],
  restored?: boolean,
): VerificationCheck {
  return {
    id: `chk-${String(n)}`,
    checkedAt: 5000 + n,
    chainId: 84532,
    contract: hex(0xc0, 40),
    submitter: hex(0xa0, 40),
    blockNumber: String(900 + n),
    result,
    ...(restored === undefined ? {} : { restored }),
  };
}

// Restored transactions are always pending on import; a terminal receipt on one was read here.
const TX_CASES: readonly [string, readonly AnchorTx[], TxStatus][] = [
  ['none', [], 'local'],
  ['pending', [tx(1, 'pending')], 'submitted'],
  ['success', [tx(1, 'success')], 'confirmed'],
  ['reverted', [tx(1, 'reverted')], 'failed'],
  ['dropped', [tx(1, 'dropped')], 'failed'],
  ['reverted+dropped', [tx(1, 'reverted'), tx(2, 'dropped')], 'failed'],
  ['pending+success', [tx(1, 'pending'), tx(2, 'success')], 'confirmed'],
  ['pending+reverted', [tx(1, 'pending'), tx(2, 'reverted')], 'submitted'],
  ['success+reverted', [tx(1, 'reverted'), tx(2, 'success')], 'confirmed'],
  ['restored pending', [tx(1, 'pending', true)], 'submitted'],
  ['restored pending explicit false', [tx(1, 'pending', false)], 'submitted'],
  ['restored pending+reverted', [tx(1, 'pending', true), tx(2, 'reverted')], 'submitted'],
  ['restored settled success', [tx(1, 'success', true)], 'confirmed'],
  ['restored settled reverted', [tx(1, 'reverted', true)], 'failed'],
  ['restored pending+own success', [tx(1, 'pending', true), tx(2, 'success')], 'confirmed'],
];

type Check = VerificationCheck;
const CHECK_CASES: readonly [string, readonly Check[], EventStatus | 'tx', string | null][] = [
  // [name, checks, status ('tx' = the tx status), alongside result]
  ['none', [], 'tx', null],
  ['match', [check(1, 'match')], 'verified', null],
  ['match explicit false', [check(1, 'match', false)], 'verified', null],
  ['mismatch', [check(1, 'mismatch')], 'tx', 'mismatch'],
  ['not_found', [check(1, 'not_found')], 'tx', 'not_found'],
  ['older match, newer mismatch', [check(1, 'match'), check(2, 'mismatch')], 'tx', 'mismatch'],
  ['older mismatch, newer match', [check(1, 'mismatch'), check(2, 'match')], 'verified', null],
  ['newer match listed first', [check(2, 'match'), check(1, 'not_found')], 'verified', null],
  ['restored match only', [check(1, 'match', true)], 'tx', null],
  ['restored mismatch only', [check(1, 'mismatch', true)], 'tx', null],
  [
    'restored match newer than own mismatch',
    [check(1, 'mismatch'), check(2, 'match', true)],
    'tx',
    'mismatch',
  ],
  [
    'restored not_found newer than own match',
    [check(1, 'match'), check(2, 'not_found', true)],
    'verified',
    null,
  ],
];

describe('deriveStatus table', () => {
  for (const [txName, txs, txStatus] of TX_CASES) {
    for (const [checkName, checks, expected, alongside] of CHECK_CASES) {
      it(`tx: ${txName} / checks: ${checkName}`, () => {
        const d = deriveStatus({ transactions: txs, verifications: checks });
        expect(d.txStatus).toBe(txStatus);
        expect(d.status).toBe(expected === 'tx' ? txStatus : expected);
        if (d.status === 'verified') {
          expect(d.check.result).toBe('match');
          expect(d.check.restored).not.toBe(true);
          expect(d.checkedAt).toBe(d.check.checkedAt);
          expect(d.blockNumber).toBe(d.check.blockNumber);
        } else {
          expect(d.check?.result ?? null).toBe(alongside);
        }
        const restoredChecks = checks.filter((c) => c.restored === true);
        expect(d.history).toEqual(restoredChecks.slice().sort((a, b) => a.checkedAt - b.checkedAt));
        expect(d.history.every((h) => h.restored === true)).toBe(true);
      });
    }
  }

  it('returns the deciding transaction by reference', () => {
    const pend = tx(1, 'pending');
    const ok = tx(2, 'success');
    expect(deriveStatus({ transactions: [pend, ok], verifications: [] }).transaction).toBe(ok);
    expect(deriveStatus({ transactions: [pend], verifications: [] }).transaction).toBe(pend);
    expect(deriveStatus({ transactions: [], verifications: [] }).transaction).toBeNull();
  });

  it('does not mutate its input', () => {
    const checks = [check(2, 'match'), check(1, 'mismatch', true)];
    const copy = structuredClone(checks);
    deriveStatus({ transactions: [], verifications: checks });
    expect(checks).toEqual(copy);
  });
});

describe('deriveStatus properties', () => {
  const receipt = fc.constantFrom<Receipt>('pending', 'success', 'reverted', 'dropped');
  const result = fc.constantFrom<VerificationCheck['result']>('match', 'mismatch', 'not_found');
  const txs = fc
    .array(fc.tuple(receipt, fc.option(fc.boolean(), { nil: undefined })), { maxLength: 5 })
    .map((a) => a.map(([r, restored], i) => tx(i, r, r === 'pending' ? restored : undefined)));
  const checks = fc
    .array(fc.tuple(result, fc.option(fc.boolean(), { nil: undefined }), fc.nat(5)), {
      maxLength: 6,
    })
    .map((a) => a.map(([r, restored, t], i) => ({ ...check(i, r, restored), checkedAt: t })));

  it('only references values present in the input', () => {
    fc.assert(
      fc.property(txs, checks, (t, c) => {
        const d = deriveStatus({ transactions: t, verifications: c });
        if (d.transaction) expect(t).toContain(d.transaction);
        if (d.check) expect(c).toContain(d.check);
        for (const h of d.history) expect(c).toContain(h);
      }),
    );
  });

  it('verified only from a non-restored match; restored-only checks never verify', () => {
    fc.assert(
      fc.property(txs, checks, (t, c) => {
        const d = deriveStatus({ transactions: t, verifications: c });
        const hasCurrentMatch = c.some((x) => x.restored !== true && x.result === 'match');
        if (d.status === 'verified') expect(hasCurrentMatch).toBe(true);
        const onlyRestored = c.map((x) => ({ ...x, restored: true }));
        expect(deriveStatus({ transactions: t, verifications: onlyRestored }).status).toBe(
          d.txStatus,
        );
      }),
    );
  });

  it('a restored pending transaction never exceeds submitted without another receipt', () => {
    fc.assert(
      fc.property(fc.array(result, { maxLength: 3 }), (rs) => {
        const d = deriveStatus({
          transactions: [tx(1, 'pending', true)],
          verifications: rs.map((r, i) => check(i, r, true)),
        });
        expect(d.status).toBe('submitted');
      }),
    );
  });
});

describe('restored transactions and the import boundary (design 5.6)', () => {
  // The model has no field that tells "imported with a terminal receipt" from "restored, then
  // settled by a receipt read here": both are restored:true with a terminal receipt. deriveStatus
  // therefore counts a restored terminal receipt as settled here. The cap for imports is
  // enforced where data enters: validateAnchorTx (used by backup restore and the local and
  // memory adapters), the cloud write mapper (anchorTxToRows) and the repository contract suite.
  it('counts a restored transaction with a terminal receipt as settled here', () => {
    expect(deriveStatus({ transactions: [tx(1, 'success', true)], verifications: [] }).status).toBe(
      'confirmed',
    );
    expect(
      deriveStatus({ transactions: [tx(1, 'reverted', true)], verifications: [] }).status,
    ).toBe('failed');
  });

  it.each(['success', 'reverted', 'dropped'] as const)(
    'the import validator rejects a restored transaction with receipt %s',
    (receipt) => {
      const result = validateAnchorTx({ ...tx(1, receipt, true), blockNumber: '5' });
      expect(result.ok).toBe(false);
      expect(validateAnchorTx(tx(1, 'pending', true)).ok).toBe(true);
    },
  );
});

describe('"Verified" text gating', () => {
  it('statusLabel yields the word only for status verified', () => {
    for (const [, txs] of TX_CASES) {
      for (const [, checks] of CHECK_CASES) {
        const d = deriveStatus({ transactions: txs, verifications: checks });
        expect(statusLabel(d).includes('Verified')).toBe(d.status === 'verified');
      }
    }
  });

  it('verifyResultLabel yields the word only for a match', () => {
    for (const result of ['match', 'mismatch', 'not_found', 'error'] as const) {
      expect(verifyResultLabel({ result }).includes('Verified')).toBe(result === 'match');
    }
  });

  it('previous-check text is history wording, not the status label', () => {
    expect(previousCheckLabel(check(1, 'match', true), '2026-01-02')).toBe(
      'Previously verified on 2026-01-02 (from backup)',
    );
    expect(previousCheckLabel(check(1, 'mismatch', true), '2026-01-02')).not.toMatch(/verified/i);
  });

  // Allow-list (keep minimal): only the helper module may contain the word in UI copy.
  const ALLOWED = new Set(['src/core/events/status.ts']);
  const srcRoot = path.resolve(__dirname, '../..');
  const repoRoot = path.resolve(srcRoot, '..');

  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = path.join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  }

  it('no other non-test source file contains the literal word "Verified"', () => {
    const offenders = walk(srcRoot)
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f))
      .filter((f) => !f.split(path.sep).includes('testing'))
      .map((f) => path.relative(repoRoot, f).split(path.sep).join('/'))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => /\bVerified\b/.test(readFileSync(path.join(repoRoot, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
