import hardhatToolboxViem from '@nomicfoundation/hardhat-toolbox-viem';
import { defineConfig } from 'hardhat/config';

export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: {
    // Pinned compiler and recorded settings (R-11.1 AC3). `cancun` keeps the runtime bytecode within
    // the opcode set every Base chain supports, whatever the compiler's default EVM target is.
    version: '0.8.34',
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'cancun',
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
  },
});
