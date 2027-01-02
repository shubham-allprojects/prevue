import { interpretBusyIndicators } from './page-quality.js';

describe('page quality interpretation', () => {
  it('reports a loading indicator that never resolves', () => {
    expect(interpretBusyIndicators(['Saving'], 4000)?.checkId).toBe('ui.loading_stuck');
  });

  it('does not report a page with no remaining loading indicator', () => {
    expect(interpretBusyIndicators([], 4000)).toBeNull();
  });
});
