import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { artifacts } from 'hardhat';
import { renderModule } from '../scripts/export-abi.ts';

describe('registryAbi export', () => {
  it('committed src/adapters/chain/registryAbi.ts matches the compiled artifact', async () => {
    const artifact = await artifacts.readArtifact('ProvenanceRegistry');
    const committed = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/adapters/chain/registryAbi.ts'),
      'utf8',
    );
    assert.equal(
      committed,
      renderModule(artifact.abi as Parameters<typeof renderModule>[0]),
      'Run `npm run export-abi` in contracts/ and commit the result.',
    );
  });
});
