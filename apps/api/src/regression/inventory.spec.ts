import {
  classifyIntroducedFinding,
  compareInventory,
  detectNewlyBrokenInteractions,
  readinessVerdict,
} from './inventory.js';

describe('regression inventory comparison', () => {
  it('treats added and removed routes and elements as expected application changes', () => {
    const result = compareInventory(
      [
        { url: 'http://app/', httpStatus: 200, title: 'Home' },
        { url: 'http://app/new', httpStatus: 200, title: 'New' },
      ],
      [{ url: 'http://app/', httpStatus: 200, title: 'Home' }],
      [{ routeUrl: 'http://app/', role: 'button', name: 'Save', selectorHint: 'button#save' }],
      [{ routeUrl: 'http://app/', role: 'link', name: 'About', selectorHint: 'a[href="/about"]' }],
    );

    expect(result.addedRoutes).toEqual(['http://app/new']);
    expect(result.changedRoutes).toEqual([]);
    expect(result.addedElements).toHaveLength(1);
    expect(result.removedElements).toHaveLength(1);
    expect(
      result.expectedChanges.some((change) => change.kind === 'route' && change.change === 'added'),
    ).toBe(true);
  });

  it('marks newly broken navigation, forms and API checks on existing surfaces as regressions', () => {
    const broken = detectNewlyBrokenInteractions(
      [
        { checkId: 'link.visible_navigation', target: 'http://app/', outcome: 'fail' },
        { checkId: 'form.required_validation', target: 'form-1', outcome: 'fail' },
        { checkId: 'api.unexpected_status', target: 'GET http://app/api/items', outcome: 'fail' },
        { checkId: 'page.http_error', target: 'http://app/new', outcome: 'fail' },
        { checkId: 'console.error', target: 'http://app/', outcome: 'fail' },
      ],
      [
        { checkId: 'link.visible_navigation', target: 'http://app/', outcome: 'pass' },
        { checkId: 'form.required_validation', target: 'form-1', outcome: 'pass' },
        { checkId: 'api.unexpected_status', target: 'GET http://app/api/items', outcome: 'pass' },
        { checkId: 'console.error', target: 'http://app/', outcome: 'fail' },
      ],
      ['http://app/new'],
    );

    expect(
      broken.filter((item) => item.classification === 'regression').map((item) => item.category),
    ).toEqual(expect.arrayContaining(['navigation', 'form', 'api']));
    expect(
      broken.some(
        (item) => item.target === 'http://app/new' && item.classification === 'expected_change',
      ),
    ).toBe(true);
    expect(broken.some((item) => item.checkId === 'console.error')).toBe(false);
  });

  it('classifies introduced findings on new routes as expected changes', () => {
    expect(classifyIntroducedFinding('page.http_error:http://app/new', ['http://app/new'])).toBe(
      'expected_change',
    );
    expect(classifyIntroducedFinding('console.error:http://app/', ['http://app/new'])).toBe(
      'regression',
    );
    expect(readinessVerdict([{ severity: 'high', status: 'open' }])).toBe('not_ready');
    expect(readinessVerdict([{ severity: 'low', status: 'open' }])).toBe('ready_with_warnings');
    expect(readinessVerdict([{ severity: 'high', status: 'resolved' }])).toBe('ready');
  });
});
