import {
  isHydrationError,
  isIgnorableConsoleError,
  isIgnorableFailedRequest,
  isSlowApplicationRequest,
  isUnhandledRejection,
} from './runtime-filters.js';

describe('runtime finding filters', () => {
  it('ignores third-party and tooling console noise', () => {
    expect(isIgnorableConsoleError('Download the React DevTools')).toBe(true);
    expect(isIgnorableConsoleError('failed', 'https://www.google-analytics.com/g/collect')).toBe(
      true,
    );
    expect(isIgnorableConsoleError('Save failed')).toBe(false);
  });

  it('keeps hydration and rejection messages as application errors', () => {
    expect(isHydrationError('Hydration failed because the initial UI does not match')).toBe(true);
    expect(isUnhandledRejection('Unhandled rejection: boom')).toBe(true);
    expect(isHydrationError('Save failed')).toBe(false);
  });

  it('does not treat analytics, maps, or auth denials as application request failures', () => {
    expect(isIgnorableFailedRequest('404 http://localhost/favicon.ico')).toBe(true);
    expect(isIgnorableFailedRequest('403 http://localhost/admin')).toBe(true);
    expect(isIgnorableFailedRequest('500 http://localhost/api/save')).toBe(false);
  });

  it('flags only slow fetch or xhr calls', () => {
    expect(
      isSlowApplicationRequest({ resourceType: 'fetch', durationMs: 3200, failed: false }),
    ).toBe(true);
    expect(
      isSlowApplicationRequest({ resourceType: 'script', durationMs: 5000, failed: false }),
    ).toBe(false);
  });
});
