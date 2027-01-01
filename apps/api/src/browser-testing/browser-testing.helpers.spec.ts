import { isScanLifecycleControl } from './browser-testing.helpers.js';
import type { ElementRecord } from './browser-testing.types.js';

function button(name: string): ElementRecord {
  return {
    id: 'el-1',
    routeId: 'route-1',
    role: 'button',
    name,
    selectorHint: 'button',
  };
}

describe('scan lifecycle button guard', () => {
  it('skips Pause and Cancel Scan on the running scan page', () => {
    expect(isScanLifecycleControl(button('Pause'), 'http://localhost:3100/scans/scan-1')).toBe(
      true,
    );
    expect(
      isScanLifecycleControl(button('Cancel Scan'), 'http://localhost:3100/scans/scan-1'),
    ).toBe(true);
    expect(isScanLifecycleControl(button('Resume'), 'http://localhost:3100/scans/scan-1')).toBe(
      true,
    );
  });

  it('still allows ordinary buttons and Pause controls outside scan pages', () => {
    expect(isScanLifecycleControl(button('Next page'), 'http://localhost:3100/scans/scan-1')).toBe(
      false,
    );
    expect(isScanLifecycleControl(button('Pause'), 'https://example.com/player')).toBe(false);
  });
});
