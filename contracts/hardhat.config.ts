import hardhatToolboxViem from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

// Pinned compiler and recorded settings (R-11.1 AC3). `cancun` keeps the runtime bytecode within the
// opcode set every Base chain supports, whatever the compiler's default EVM target is.
const compiler = {
  version: '0.8.34',
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: 'cancun',
  },
} as const;

export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: {
    // Both profiles use the same compiler configuration. Ignition and `hardhat verify` build with
    // the `production` profile, which does not inherit `default`'s settings, so it is set
    // explicitly: what is deployed is what is recorded.
    profiles: {
      default: compiler,
      production: compiler,
    },
  },
  paths: {
    tests: { nodejs: './test' },
  },
  networks: {
    // Simulated OP Stack network so execution rules resemble Base (R-11.1 AC6).
    hardhatOp: {
      type: 'edr-simulated',
      chainType: 'op',
    },
    // Base Sepolia (R-11.2). Both values are configuration variables, resolved only when this
    // network is used: from the encrypted Hardhat keystore (`hardhat keystore set ...`) or from an
    // environment variable of the same name. Nothing secret is stored in this file.
    baseSepolia: {
      type: 'http',
      chainType: 'op',
      chainId: 84532,
      url: configVariable('BASE_SEPOLIA_RPC_URL'),
      accounts: [configVariable('BASE_SEPOLIA_PRIVATE_KEY')],
    },
  },
});
