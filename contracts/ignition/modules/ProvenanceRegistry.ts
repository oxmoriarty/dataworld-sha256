import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Deploys the immutable ProvenanceRegistry. It has no constructor arguments, owner or parameters,
 * so there is nothing to configure and nothing secret in this module.
 */
export default buildModule('ProvenanceRegistry', (m) => {
  const registry = m.contract('ProvenanceRegistry');
  return { registry };
});
