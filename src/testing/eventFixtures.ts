/**
 * Fixed event fixtures for P11.2. Every canonical string below is written by hand from the
 * spec rules (sorted keys, no whitespace, NFC), not produced by the code under test.
 * Every hash literal was computed once with the SECOND library (js-sha3, keccak256 over
 * the string, which js-sha3 encodes as UTF-8 itself) by a throwaway script (deleted) and pasted
 * here. Dataset hash literals cover the v1 document {domain, entities, relationships,
 * schemaVersion}; envelope hashes embed that dataset hash, so they were recomputed from the
 * hand-written envelope strings. Tests assert the
 * production path (viem) against these literals.
 *
 * Keccak-256 known answers (not computed by this code base):
 * - "" -> 0xc5d24601...5d85a470: go-ethereum core/types/hashes.go (EmptyCodeHash).
 * - "abc" -> 0x4e03657a...12d6c45: go-ethereum crypto/crypto_test.go (TestKeccak256Hash).
 * SHA3-256 (NIST FIPS 202, a different function) known answers:
 * - "" -> 0xa7ffc6f8...80f8434a: XKCP ShortMsgKAT_SHA3-256.txt (Len = 0) and Bouncy Castle
 *   SHA3DigestTest.
 * - "abc" -> 0x3a985da7...11431532: Bouncy Castle SHA3DigestTest.
 */

export const KECCAK_EMPTY = '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470';
export const KECCAK_ABC = '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45';
export const SHA3_256_EMPTY = '0xa7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a';
export const SHA3_256_ABC = '0x3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532';

export const FIXTURE_SALT = '0x000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
export const FIXTURE_CREATED_AT = 1700000000;

/** World used for the dataset hash fixture (entities listed out of key order on purpose). */
export const FIXTURE_DATASET_JSON =
  '{"domain":"dataworld.dataset","entities":[{"attributes":{"region":"north"},"description":"First","key":"a","name":"Alpha","type":"supplier","typeLabel":"Supplier"},' +
  '{"attributes":{},"key":"b","name":"Beta","type":"factory","typeLabel":"Factory"}],' +
  '"relationships":[{"attributes":{},"destination":"b","key":"r1","source":"a","type":"supplies","typeLabel":"supplies"}],"schemaVersion":1}';
// Same document with the domain changed to "dataworld.datasetx", or schemaVersion changed to 2
// (each edited by hand in the canonical string above, hashed with js-sha3).
export const FIXTURE_DATASET_JSON_BAD_DOMAIN = FIXTURE_DATASET_JSON.replace(
  'dataworld.dataset',
  'dataworld.datasetx',
);
export const FIXTURE_DATASET_HASH_BAD_DOMAIN =
  '0xe94130bc38cf4d55f8ee4936ac095b97bcc4bb3e8055d02068af78730353a896';
export const FIXTURE_DATASET_JSON_VERSION_2 = FIXTURE_DATASET_JSON.replace(
  '"schemaVersion":1',
  '"schemaVersion":2',
);
export const FIXTURE_DATASET_HASH_VERSION_2 =
  '0x52ab4f64f66fdc334979c85ab87e77a60860bfc525d172ab7b81e6f4950f962b';
export const FIXTURE_EMPTY_DATASET_JSON =
  '{"domain":"dataworld.dataset","entities":[],"relationships":[],"schemaVersion":1}';
export const FIXTURE_EMPTY_DATASET_HASH =
  '0x03af7b07f01443a64cd39823da079cdd00b758df2ee9fa1671c271b958acfccb';
export const FIXTURE_DATASET_HASH =
  '0xfceae2e62467cc278631a4fc4ca7bd30c166735d469d9e33eea07224524b3ac8';

const ENVELOPE_TAIL =
  `"domain":"dataworld.event","salt":"${FIXTURE_SALT}","schemaVersion":1,` +
  `"type":"TYPE","worldDatasetHash":"${FIXTURE_DATASET_HASH}"}`;
function envelopeJson(type: string, data: string): string {
  return `{"createdAt":1700000000,"data":${data},${ENVELOPE_TAIL.replace('TYPE', type)}`;
}

export const FIXTURE_SCENARIO_REPORT_JSON = envelopeJson(
  'scenario_report',
  '{"affected":["b","c"],"affectedRelationships":["r1","r2"],' +
    '"counts":{"affected":2,"affectedRelationships":2,"disrupted":1},' +
    `"datasetHash":"${FIXTURE_DATASET_HASH}","disrupted":["a"],"flowTypes":["goods"]}`,
);
export const FIXTURE_SCENARIO_REPORT_HASH =
  '0x1a1218edcf093d37b205d01c40900f2911351d1ccce63f410d8a9afe5d42ded5';

export const FIXTURE_ENTITY_STATE_CHANGE_JSON = envelopeJson(
  'entity_state_change',
  '{"entityKey":"a","newState":"offline","note":"Valve closed – café","previousState":"operational"}',
);
export const FIXTURE_ENTITY_STATE_CHANGE_HASH =
  '0x42252c99d89952b8b5807002f4767088fc3e0830fe087582abf08b284ebad33a';

export const FIXTURE_DATASET_SNAPSHOT_JSON = envelopeJson(
  'dataset_snapshot',
  `{"counts":{"entities":2,"relationships":1},"datasetHash":"${FIXTURE_DATASET_HASH}"}`,
);
export const FIXTURE_DATASET_SNAPSHOT_HASH =
  '0xf9bc865a0143673941747414d8276f9c4726523603284d53e1c795acb1889b7a';
