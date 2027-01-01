import { isConfirmedByReproduction, type ReproductionSignals } from './ai-scan.confirm.js';

const base: ReproductionSignals = {
  actualBehavior: 'Customer orders never appear because loading fails.',
  visibleText: 'Welcome',
  consoleErrors: [],
  network: [],
  submittedInvalidValue: false,
  blockedDependencies: 0,
};
const url = 'http://127.0.0.1:9000/orders';

describe('isConfirmedByReproduction', () => {
  it('confirms real failures', () => {
    expect(
      isConfirmedByReproduction({
        ...base,
        network: [{ method: 'GET', url, status: 500, failed: true }],
      }),
    ).toBe(true);
    expect(
      isConfirmedByReproduction({ ...base, consoleErrors: ['TypeError: x is undefined'] }),
    ).toBe(true);
    expect(isConfirmedByReproduction({ ...base, visibleText: 'Customer orders: loading' })).toBe(
      true,
    );
    expect(isConfirmedByReproduction(base)).toBe(false);
  });

  it('never confirms a defect from a request Prevue blocked', () => {
    expect(
      isConfirmedByReproduction({
        ...base,
        visibleText: 'Customer orders: loading fails',
        consoleErrors: ['TypeError: Failed to fetch'],
        network: [{ method: 'GET', url, status: null, failed: false, blocked: true }],
        blockedDependencies: 1,
      }),
    ).toBe(false);
  });

  it('still confirms independent failures when something else was blocked', () => {
    expect(
      isConfirmedByReproduction({
        ...base,
        network: [{ method: 'GET', url, status: 500, failed: true }],
        blockedDependencies: 1,
      }),
    ).toBe(true);
    expect(
      isConfirmedByReproduction({
        ...base,
        visibleText: 'Thanks, we received your message',
        submittedInvalidValue: true,
        blockedDependencies: 1,
      }),
    ).toBe(true);
  });
});
