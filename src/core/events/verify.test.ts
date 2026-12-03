import { describe, expect, it } from 'vitest';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../../testing/eventFixtures';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import {
  VERIFICATION_MEANING_TEXT,
  checkEventRecord,
  checkVerificationTarget,
  classifyAnchor,
  type VerifyEventInput,
} from './verify';

const input: VerifyEventInput = {
  canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
  salt: FIXTURE_SALT,
  eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  submitter: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
  chainId: 84532,
  contract: '0x1234567890abcdef1234567890abcdef12345678',
};

describe('pure verification steps (second Keccak implementation injected)', () => {
  it('an intact record passes', () => {
    expect(checkEventRecord(input, referenceKeccak256)).toBeNull();
  });

  it('one changed character is a mismatch', () => {
    const r = checkEventRecord(
      { ...input, canonicalJson: input.canonicalJson.replace('Valve', 'valve') },
      referenceKeccak256,
    );
    expect(r).toMatchObject({ result: 'mismatch', reason: 'hash_changed' });
  });

  it('target check compares chain and contract exactly', () => {
    const target = { chainId: 84532, contract: input.contract as `0x${string}` };
    expect(checkVerificationTarget(input, target)).toBeNull();
    expect(checkVerificationTarget({ ...input, chainId: 8453 }, target)).toMatchObject({
      reason: 'chain_mismatch',
    });
    expect(
      checkVerificationTarget({ ...input, contract: `0x${'1'.repeat(40)}` }, target),
    ).toMatchObject({ reason: 'contract_mismatch' });
  });

  it('classifyAnchor turns decimal values into strings', () => {
    const r = classifyAnchor(input, { exists: true, timestamp: 12n, blockNumber: 34n }, 'config');
    expect(r).toMatchObject({ result: 'match', onchainTimestamp: '12', blockNumber: '34' });
  });
});

describe('meaning text (R-10.2)', () => {
  it('says what a match does not prove, and avoids the gated word', () => {
    expect(VERIFICATION_MEANING_TEXT).toContain(
      'does not prove that the content of the record is true',
    );
    expect(VERIFICATION_MEANING_TEXT).toContain('event it describes happened');
    expect(VERIFICATION_MEANING_TEXT).not.toMatch(/\bVerified\b/);
  });
});
