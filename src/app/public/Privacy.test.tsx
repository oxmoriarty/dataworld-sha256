// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACCOUNT_REMOVAL_NOTICE,
  ACCOUNT_UNAFFECTED,
  ON_CHAIN_NOTICE,
} from '../../services/storage/deletionWording';
import PrivacyView from './Privacy';
import {
  NOTICE_ACCOUNT_REMOVAL,
  NOTICE_ACCOUNT_UNAFFECTED,
  NOTICE_ON_CHAIN,
  NOTICE_SECTIONS,
} from './privacyNotice';

afterEach(cleanup);

const STATEMENTS = NOTICE_SECTIONS.flatMap((s) => s.statements);

/** Same detector as `services/storage/deletionWording.test.ts` (R-19.8 AC3), applied to the notice. */
const IMPLIES_ACCOUNT_REMOVAL: readonly RegExp[] = [
  /\b(delete|deletes|deleting|erase|erases|erasing|close|closes|cancel|cancels)\s+(all\s+)?(of\s+)?(my\s+|your\s+|the\s+)?(account|registration|login|profile)\b/i,
  /(?<!\bnot\s)\b(remove|removes|removing|wipe|wipes)\s+(my\s+|your\s+|the\s+)?(account|registration|login)\b/i,
  /\b(account|registration|login)\s+(will\s+be\s+|is\s+|was\s+|are\s+|were\s+)?(deleted|erased|removed|closed|wiped)\b/i,
  /\band\s+your\s+account\b/i,
];

function impliesAccountRemoval(text: string): boolean {
  const stripped = text.replaceAll(ACCOUNT_REMOVAL_NOTICE, '').replaceAll(ACCOUNT_UNAFFECTED, '');
  return IMPLIES_ACCOUNT_REMOVAL.some((p) => p.test(stripped));
}

describe('Privacy notice', () => {
  it('renders without any provider, with no placeholder marker', () => {
    const { container } = render(<PrivacyView />);
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
    expect(container.textContent).not.toMatch(/placeholder/i);
  });

  it('renders every statement of every section, under its heading', () => {
    render(<PrivacyView />);
    for (const section of NOTICE_SECTIONS) {
      const heading = screen.getByRole('heading', { level: 2, name: section.heading });
      const region = heading.closest('section');
      for (const statement of section.statements) {
        expect(region?.textContent, statement.id).toContain(statement.text);
      }
    }
  });

  it('links its sections with anchors that exist', () => {
    const { container } = render(<PrivacyView />);
    const nav = screen.getByRole('navigation', { name: 'Sections of this notice' });
    for (const a of nav.querySelectorAll('a')) {
      const id = (a.getAttribute('href') ?? '').slice(1);
      expect(container.querySelector(`[id="${id}"]`), id).not.toBeNull();
    }
  });

  it('has a unique id and a design source for every statement', () => {
    const ids = STATEMENTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of STATEMENTS) expect(s.source.trim(), s.id).not.toBe('');
  });

  it('keeps docs/privacy-notice.md in step: every statement, its source and its sync marker', () => {
    const doc = readFileSync('docs/privacy-notice.md', 'utf8');
    for (const s of STATEMENTS) {
      const row = doc.split('\n').find((line) => line.startsWith(`| \`${s.id}\``));
      expect(row, s.id).toBeDefined();
      expect(row, s.id).toContain(s.source);
      expect(row?.includes('Depends on sync'), s.id).toBe(s.syncDependent === true);
    }
  });

  it('covers every topic of design 12.7 and R-19.5', () => {
    const { container } = render(<PrivacyView />);
    const text = container.textContent;
    const topics: readonly [string, RegExp][] = [
      ['email and password hash in Supabase Auth', /email address and a password hash/],
      ['full name in user metadata', /full name is kept in the user metadata/],
      ['no profiles table', /no separate profile table/],
      ['application data in Supabase', /worlds[\s\S]*are saved in Supabase/],
      ['provenance payloads and salts', /canonical payload and their salt/],
      ['administrators can read provenance', /Authorized project administrators can read them/],
      ['private buckets', /private storage buckets/],
      ['session in browser storage', /session is kept in browser storage/],
      [
        'IndexedDB copy with salts, outbox and import state',
        /IndexedDB[\s\S]*salts[\s\S]*waiting to be sent[\s\S]*imports/,
      ],
      ['cache not end-to-end encrypted', /not end-to-end encrypted/],
      ['sealing and purge limits', /Sealing it and removing it at logout[\s\S]*developer tools/],
      ['service worker has no private data', /service worker[\s\S]*no private data/],
      ['public assets', /code and the synthetic sample CSV files are public/],
      ['logout cache behaviour', /When you log out, the copy of your data on this device/],
      [
        'chain: hash plus address, contract, tx hash, block time',
        /32-byte event hash[\s\S]*contract address, the transaction hash and the block time/,
      ],
      ['chain is public, permanent, undeletable', /public and permanent[\s\S]*cannot be deleted/],
      ['linkability and dedicated wallet', /link anchors[\s\S]*dedicated wallet/],
      ['bundles reveal payload and salt', /payload and the salt/],
      ['backups', /backup file holds/],
      ['HTTPS', /HTTPS/],
      ['no claim that admins cannot read', /administrators can access the data/],
      ['Gmail', /Gmail account that the administrator runs[\s\S]*Google sees the recipient/],
      ['IP logs', /may record IP addresses/],
      ['no tracking', /no analytics, advertising or tracking code/],
      ['delete data', /Delete all my data/],
      ['administrator removes the account', /handled by the administrator/],
      [
        'what remains after removal',
        /anchors on the chain, backups and bundles you hold, and copies in browsers remain/,
      ],
    ];
    for (const [name, pattern] of topics) expect(text, name).toMatch(pattern);
  });

  it('makes none of the claims the design forbids', () => {
    const { container } = render(<PrivacyView />);
    const text = container.textContent.toLowerCase();
    expect(text).not.toMatch(
      /\bis end-to-end encrypted|are end-to-end encrypted|encrypted end-to-end/,
    );
    expect(text).not.toMatch(/cannot read|can not read|unable to read|cannot access|cannot see/);
    expect(text).not.toMatch(/administrators? (can ?not|cannot|do not|does not|will not)/);
    expect(text).not.toMatch(/deleting your data removes your account/);
    expect(text).not.toMatch(/proves? (the )?truth|proof of truth/);
    expect(text).not.toMatch(
      /\b(anonymous|untraceable|unlinkable|fully private|completely private)\b/,
    );
    expect(text).not.toMatch(/delete (your |my )?account/);
    expect(text).toContain('does not provide end-to-end encryption');
    expect(text).toContain('not end-to-end encrypted');
  });

  it('says the account is unaffected by data deletion, in the same words as the deletion controls', () => {
    expect(NOTICE_ACCOUNT_UNAFFECTED).toBe(ACCOUNT_UNAFFECTED);
    expect(NOTICE_ACCOUNT_REMOVAL).toBe(ACCOUNT_REMOVAL_NOTICE);
    expect(NOTICE_ON_CHAIN).toBe(ON_CHAIN_NOTICE);
    const { container } = render(<PrivacyView />);
    expect(container.textContent).toContain(ACCOUNT_UNAFFECTED);
    expect(container.textContent).toContain(ACCOUNT_REMOVAL_NOTICE);
  });

  it('never implies that deleting application data removes the account, or the reverse', () => {
    // These two describe what the administrator does after a removal request, so they must name
    // account removal. Both follow the sentence that says the administrator handles it.
    const describesRemoval = ['removal-process', 'removal-remaining'];
    const ids = STATEMENTS.map((s) => s.id);
    expect(ids.indexOf('removal-process')).toBeGreaterThan(ids.indexOf('removal-notice'));
    for (const s of STATEMENTS) {
      if (describesRemoval.includes(s.id)) continue;
      expect(impliesAccountRemoval(s.text), s.id).toBe(false);
    }
    // The detector itself must still catch the bad sentences.
    for (const bad of [
      'Delete all my data and your account.',
      'Deleting your data removes your account.',
      'Your account is deleted.',
    ]) {
      expect(impliesAccountRemoval(bad), bad).toBe(true);
    }
  });

  it('offers no deletion control and no data of the user', () => {
    const { container } = render(<PrivacyView />);
    expect(container.querySelectorAll('button, input, form, textarea, select')).toHaveLength(0);
  });

  it('imports nothing from protected code, state or services', () => {
    const page = readFileSync('src/app/public/Privacy.tsx', 'utf8');
    expect(page.match(/^import .*$/gm)).toEqual([
      "import { NOTICE_INTRO, NOTICE_SECTIONS } from './privacyNotice';",
    ]);
    expect(readFileSync('src/app/public/privacyNotice.ts', 'utf8')).not.toMatch(/^import /m);
  });

  it('has no axe violations', async () => {
    const { container } = render(<PrivacyView />);
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
