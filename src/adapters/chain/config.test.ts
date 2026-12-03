import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import {
  anchoringAvailability,
  BASE_SEPOLIA_CHAIN_ID,
  DEFAULT_BASE_RPC_URL,
  normalizeAddress,
  parseChainConfig,
} from './config';

const ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';

describe('parseChainConfig', () => {
  it('accepts a lower-case address and defaults the RPC URL', () => {
    const r = parseChainConfig({ VITE_REGISTRY_ADDRESS: ADDRESS });
    expect(r).toEqual({
      ok: true,
      value: { chainId: BASE_SEPOLIA_CHAIN_ID, contract: ADDRESS, rpcUrl: DEFAULT_BASE_RPC_URL },
    });
  });

  it('accepts a valid checksum address and stores it lower-case', () => {
    const r = parseChainConfig({ VITE_REGISTRY_ADDRESS: getAddress(ADDRESS) });
    expect(r.ok && r.value.contract).toBe(ADDRESS);
  });

  it('accepts a custom https RPC URL, and http only for localhost', () => {
    const https = parseChainConfig({
      VITE_REGISTRY_ADDRESS: ADDRESS,
      VITE_BASE_RPC_URL: 'https://rpc.example.org/v1',
    });
    expect(https.ok && https.value.rpcUrl).toBe('https://rpc.example.org/v1');
    const local = parseChainConfig({
      VITE_REGISTRY_ADDRESS: ADDRESS,
      VITE_BASE_RPC_URL: 'http://127.0.0.1:8545',
    });
    expect(local.ok).toBe(true);
  });

  it.each([undefined, null, '', '   '])('unset address %j gives address_unset', (value) => {
    const r = parseChainConfig({ VITE_REGISTRY_ADDRESS: value });
    expect(!r.ok && r.error.code).toBe('address_unset');
  });

  it.each([
    '0x1234',
    'not an address',
    `0x${'g'.repeat(40)}`,
    `0x${'0'.repeat(40)}`,
    // Mixed case with a wrong checksum.
    '0x1234567890AbCdEf1234567890abcdef12345678',
    42,
  ])('invalid address %j gives address_invalid', (value) => {
    const r = parseChainConfig({ VITE_REGISTRY_ADDRESS: value });
    expect(!r.ok && r.error.code).toBe('address_invalid');
  });

  it.each([
    'http://rpc.example.org',
    'ftp://rpc.example.org',
    'wss://rpc.example.org',
    'https://user:pass@rpc.example.org',
    'nonsense',
  ])('rejects RPC URL %s', (url) => {
    const r = parseChainConfig({ VITE_REGISTRY_ADDRESS: ADDRESS, VITE_BASE_RPC_URL: url });
    expect(!r.ok && r.error.code).toBe('rpc_url_invalid');
  });
});

describe('anchoringAvailability', () => {
  it('is available with a valid address', () => {
    const a = anchoringAvailability({ VITE_REGISTRY_ADDRESS: ADDRESS });
    expect(a.available).toBe(true);
  });

  it('unset address disables anchoring and names the variable', () => {
    const a = anchoringAvailability({});
    expect(a).toEqual({
      available: false,
      reason: 'address_unset',
      message:
        'Anchoring is not available: the registry contract address is not configured (VITE_REGISTRY_ADDRESS).',
    });
  });

  it('an invalid address disables anchoring with a different reason', () => {
    const a = anchoringAvailability({ VITE_REGISTRY_ADDRESS: '0x12' });
    expect(a.available).toBe(false);
    if (!a.available) {
      expect(a.reason).toBe('address_invalid');
      expect(a.message).toContain('not a valid address');
    }
  });

  it('never echoes a configured value in the message', () => {
    const a = anchoringAvailability({
      VITE_REGISTRY_ADDRESS: ADDRESS,
      VITE_BASE_RPC_URL: 'https://user:secret@rpc.example.org',
    });
    expect(a.available).toBe(false);
    if (!a.available) expect(a.message).not.toContain('secret');
  });
});

describe('normalizeAddress', () => {
  it('trims and lower-cases', () => {
    expect(normalizeAddress(`  ${getAddress(ADDRESS)} `)).toBe(ADDRESS);
  });
});
