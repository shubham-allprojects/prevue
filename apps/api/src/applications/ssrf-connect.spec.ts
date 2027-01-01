import { createSafeLookup } from './ssrf-connect.js';

describe('createSafeLookup', () => {
  it('allows loopback resolution only when the destination is a local scan host', async () => {
    await expect(lookupAll('localhost', true)).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ address: expect.any(String) })]),
    );
    await expect(lookupAll('localtest.me', false)).rejects.toThrow(
      'URL must not target a private or reserved address.',
    );
  });

  it('allows public addresses for resolvable public hosts', async () => {
    const records = await lookupAll('example.com', false);
    expect(records.length).toBeGreaterThan(0);
    expect(
      records.every((record) => record.address !== '127.0.0.1' && record.address !== '::1'),
    ).toBe(true);
  });
});

function lookupAll(
  hostname: string,
  allowLoopback: boolean,
): Promise<Array<{ address: string; family: number }>> {
  return new Promise((resolve, reject) => {
    createSafeLookup(allowLoopback)(hostname, { all: true }, (error, addresses) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(addresses as Array<{ address: string; family: number }>);
    });
  });
}
