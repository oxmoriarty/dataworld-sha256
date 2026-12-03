import { decodeFunctionData, encodeFunctionData, toFunctionSelector, zeroHash } from 'viem';
import { describe, expect, it } from 'vitest';
import { registryAbi } from './registryAbi.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;

describe('registryAbi', () => {
  it('encodes anchor calldata as a 4-byte selector plus one 32-byte word', () => {
    const data = encodeFunctionData({ abi: registryAbi, functionName: 'anchor', args: [HASH] });
    // "0x" + 2 hex characters per byte.
    expect((data.length - 2) / 2).toBe(4 + 32);
    expect(data.slice(0, 10)).toBe(toFunctionSelector('anchor(bytes32)'));
    expect(data.slice(10)).toBe(HASH.slice(2));
    expect(decodeFunctionData({ abi: registryAbi, data })).toEqual({
      functionName: 'anchor',
      args: [HASH],
    });
  });

  it('encodes the zero hash as well (the contract, not the encoder, rejects it)', () => {
    const data = encodeFunctionData({ abi: registryAbi, functionName: 'anchor', args: [zeroHash] });
    expect((data.length - 2) / 2).toBe(36);
  });

  it('has exactly the interface of the design: two functions, one event, two errors', () => {
    const signature = (item: (typeof registryAbi)[number]): string =>
      `${item.type} ${'name' in item ? item.name : ''}(${item.inputs
        .map((i) => `${i.type}${'indexed' in i && i.indexed ? ' indexed' : ''}`)
        .join(',')})`;
    expect(registryAbi.map(signature).sort()).toEqual(
      [
        'error AlreadyAnchored(address,bytes32)',
        'error ZeroHash()',
        'event EventAnchored(address indexed,bytes32 indexed,uint64)',
        'function anchor(bytes32)',
        'function getAnchor(address,bytes32)',
      ].sort(),
    );
  });

  it('has no payable function, receive or fallback', () => {
    for (const item of registryAbi) {
      expect(['function', 'event', 'error']).toContain(item.type);
      if (item.type === 'function') expect(['nonpayable', 'view']).toContain(item.stateMutability);
    }
  });

  it('describes anchor as state-changing and getAnchor as a view returning (bool, uint64)', () => {
    const anchor = registryAbi.find((i) => i.type === 'function' && i.name === 'anchor');
    const getAnchor = registryAbi.find((i) => i.type === 'function' && i.name === 'getAnchor');
    expect(anchor).toMatchObject({ stateMutability: 'nonpayable', outputs: [] });
    expect(getAnchor).toMatchObject({
      stateMutability: 'view',
      outputs: [
        { name: 'exists', type: 'bool' },
        { name: 'timestamp', type: 'uint64' },
      ],
    });
  });
});
