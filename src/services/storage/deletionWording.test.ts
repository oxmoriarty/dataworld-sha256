import { describe, expect, it } from 'vitest';
import type { DeleteAllReport } from './deleteAllData';
import {
  ACCOUNT_REMOVAL_HOW_TO,
  ACCOUNT_REMOVAL_NOTICE,
  ACCOUNT_UNAFFECTED,
  DELETE_ALL_ACCOUNT_NOTE,
  DELETE_ALL_INTRO,
  DELETE_ALL_LOCAL_NOTE,
  DELETE_BACKUP_TEXT,
  DELETE_EVENT_TEXT,
  DELETE_FILE_TEXT,
  DELETE_REPORT_TEXT,
  ON_CHAIN_NOTICE,
  deleteAllSummary,
  deleteScenarioText,
  deleteWorldText,
} from './deletionWording';

/**
 * Wording rule (R-19.8 AC3): no deletion control or message may imply that deleting application
 * data removes the account (or the reverse). The detector is itself tested on bad samples, so a
 * change that weakens it fails here.
 */
const IMPLIES_ACCOUNT_REMOVAL: readonly RegExp[] = [
  /\b(delete|deletes|deleting|erase|erases|erasing|close|closes|cancel|cancels)\s+(all\s+)?(of\s+)?(my\s+|your\s+|the\s+)?(account|registration|login|profile)\b/i,
  /(?<!\bnot\s)\b(remove|removes|removing|wipe|wipes)\s+(my\s+|your\s+|the\s+)?(account|registration|login)\b/i,
  /\b(account|registration|login)\s+(will\s+be\s+|is\s+|was\s+|are\s+|were\s+)?(deleted|erased|removed|closed|wiped)\b/i,
  /\band\s+your\s+account\b/i,
];

export function impliesAccountRemoval(text: string): boolean {
  // The standard sentences state the opposite; they are checked on their own below.
  const stripped = text
    .replaceAll(ACCOUNT_REMOVAL_NOTICE, '')
    .replaceAll(DELETE_ALL_ACCOUNT_NOTE, '')
    .replaceAll(ACCOUNT_UNAFFECTED, '');
  return IMPLIES_ACCOUNT_REMOVAL.some((p) => p.test(stripped));
}

const report = (over: Partial<DeleteAllReport> = {}): DeleteAllReport => ({
  objectsRemoved: 3,
  orphans: [],
  storageListingFailed: false,
  capacity: false,
  worlds: { deleted: 2, failed: 0, listingFailed: false },
  backups: { deleted: 1, failed: 0, listingFailed: false },
  events: { deleted: 4, failed: 0, listingFailed: false },
  unidentifiedEvents: 0,
  complete: true,
  ...over,
});

const everyReportVariant: readonly DeleteAllReport[] = [
  report(),
  report({ complete: false, orphans: ['u/a.csv'], capacity: true, capacityKind: 'space' }),
  report({ complete: false, orphans: ['u/a.csv'], capacity: true, capacityKind: 'service' }),
  report({ complete: false, orphans: ['u/a.csv', 'u/b.csv'] }),
  report({ complete: false, capacity: true }),
  report({ complete: false, storageListingFailed: true }),
  report({ complete: false, worlds: { deleted: 0, failed: 2, listingFailed: true } }),
  report({ complete: false, backups: { deleted: 0, failed: 1, listingFailed: true } }),
  report({ complete: false, events: { deleted: 0, failed: 3, listingFailed: true } }),
  report({ complete: false, unidentifiedEvents: 1 }),
];

describe('the wording check', () => {
  it('fails on text that implies data deletion removes the account', () => {
    const bad = [
      'Delete account',
      'Delete my account and all data',
      'This deletes your account.',
      'Deleting all of your data also removes your account.',
      'Everything is erased, and your account will be deleted.',
      'All data and your account were removed.',
      'Your registration is closed.',
      'Close my account',
      'Your account is deleted.',
    ];
    for (const sample of bad) expect(impliesAccountRemoval(sample), sample).toBe(true);
  });

  it('accepts the sentences that keep the two apart', () => {
    const good = [
      ACCOUNT_UNAFFECTED,
      ACCOUNT_REMOVAL_NOTICE,
      DELETE_ALL_ACCOUNT_NOTE,
      'Deleting your application data does not remove your account.',
    ];
    for (const sample of good) expect(impliesAccountRemoval(sample), sample).toBe(false);
  });
});

describe('deletion wording', () => {
  const messages: readonly [string, string][] = [
    [
      'delete all, intro and notes',
      `${DELETE_ALL_INTRO} ${DELETE_ALL_LOCAL_NOTE} ${DELETE_ALL_ACCOUNT_NOTE}`,
    ],
    ['delete world', deleteWorldText('Plant', true)],
    ['delete world without files', deleteWorldText('Plant', false)],
    ['delete scenario', deleteScenarioText('Offline: A')],
    ['delete report', DELETE_REPORT_TEXT],
    ['delete event', DELETE_EVENT_TEXT],
    ['delete file', DELETE_FILE_TEXT],
    ['delete backup', DELETE_BACKUP_TEXT],
    ['account removal notice', ACCOUNT_REMOVAL_NOTICE],
    ['account removal how to', ACCOUNT_REMOVAL_HOW_TO],
    ...everyReportVariant.map((r, i): [string, string] => [
      `delete all result ${String(i)}`,
      deleteAllSummary(r).join(' '),
    ]),
  ];

  it.each(messages)('%s does not imply that the account is removed', (_name, text) => {
    expect(impliesAccountRemoval(text)).toBe(false);
  });

  it('says in every deletion confirmation and every result that the account is unaffected', () => {
    const needing = [
      deleteScenarioText('S'),
      DELETE_REPORT_TEXT,
      DELETE_EVENT_TEXT,
      DELETE_FILE_TEXT,
      DELETE_BACKUP_TEXT,
      ...everyReportVariant.map((r) => deleteAllSummary(r).join(' ')),
      DELETE_ALL_ACCOUNT_NOTE,
    ];
    for (const text of needing) expect(text).toMatch(/account is unaffected/i);
  });

  it('states the on-chain notice wherever a provenance record can be deleted', () => {
    expect(DELETE_EVENT_TEXT).toContain(ON_CHAIN_NOTICE);
    expect(ON_CHAIN_NOTICE).toMatch(/Base Sepolia/);
    expect(ON_CHAIN_NOTICE).toMatch(/stay on the chain/);
    for (const r of everyReportVariant) expect(deleteAllSummary(r)).toContain(ON_CHAIN_NOTICE);
  });

  it('names what is left behind and does not hide failures', () => {
    const lines = deleteAllSummary(
      report({
        complete: false,
        orphans: ['u/a.csv'],
        worlds: { deleted: 0, failed: 2, listingFailed: false },
      }),
    ).join(' ');
    expect(lines).toMatch(/Not everything could be deleted/);
    expect(lines).toMatch(/1 stored file could not be removed/);
    expect(lines).toMatch(/2 worlds could not be deleted/);
    expect(deleteAllSummary(report())[0]).toBe('All of your application data was deleted.');
  });
});
