import { groupFindings } from './finding-grouping.js';
import { findingGroupKey, normalizeFindingText } from './finding-signature.js';

function finding(
  overrides: Partial<Parameters<typeof findingGroupKey>[0]> &
    Pick<Parameters<typeof findingGroupKey>[0], 'id' | 'fingerprint'>,
) {
  return {
    scanId: 'scan-1',
    classification: 'confirmed_defect',
    module: 'browser',
    severity: 'medium',
    title: overrides.fingerprint,
    status: 'open',
    comparison: 'introduced',
    createdAt: '2026-12-31T10:00:00.000Z',
    ...overrides,
  };
}

describe('finding grouping', () => {
  it('groups the same console error across pages and ignores volatile CSP tokens', () => {
    const first = finding({
      id: 'a',
      fingerprint: 'console.error:http://localhost:3100/scans/one',
      affectedUrl: 'http://localhost:3100/scans/one',
      rootCause:
        'Console errors on http://localhost:3100/scans/one: Applying inline style violates CSP nonce-aaa sha256-abc=',
      evidenceNotes: [
        'Screenshot stored at scan-1/console.error-http_localhost_3100_scans_aaaaaaaaaaaaaaaaaaaa.png.',
      ],
    });
    const second = finding({
      id: 'b',
      fingerprint: 'console.error:http://localhost:3100/scans/two',
      affectedUrl: 'http://localhost:3100/scans/two',
      createdAt: '2026-12-31T10:01:00.000Z',
      rootCause:
        'Console errors on http://localhost:3100/scans/two: Applying inline style violates CSP nonce-bbb sha256-def=',
      evidenceNotes: [
        'Screenshot stored at scan-1/console.error-http_localhost_3100_scans_bbbbbbbbbbbbbbbbbbbb.png.',
      ],
    });

    const groups = groupFindings([first, second]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.occurrences.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('keeps similar console errors separate when the recorded messages differ', () => {
    const cspOnly = finding({
      id: 'a',
      fingerprint: 'console.error:http://localhost:3100/one',
      affectedUrl: 'http://localhost:3100/one',
      rootCause: 'Console errors: Applying inline style violates CSP',
    });
    const cspAndConflict = finding({
      id: 'b',
      fingerprint: 'console.error:http://localhost:3100/two',
      affectedUrl: 'http://localhost:3100/two',
      rootCause:
        'Console errors: Applying inline style violates CSP; Failed to load resource: 409 Conflict',
    });

    expect(groupFindings([cspOnly, cspAndConflict])).toHaveLength(2);
  });

  it('does not merge findings solely because they share severity or module', () => {
    const network = finding({
      id: 'a',
      fingerprint: 'network.request_failed:http://localhost:3100/one',
      affectedUrl: 'http://localhost:3100/one',
      rootCause: 'Failed requests: 409 http://localhost:3100/backend/scans',
    });
    const api = finding({
      id: 'b',
      fingerprint: 'api.unexpected_status:POST http://localhost:3100/backend/scans',
      module: 'api',
      affectedUrl: 'http://localhost:3100/backend/scans',
      rootCause: 'Recorded api_exchange HTTP 409',
    });

    expect(groupFindings([network, api])).toHaveLength(2);
  });

  it('does not group findings from different scans', () => {
    const left = finding({
      id: 'a',
      scanId: 'scan-1',
      fingerprint: 'console.error:http://localhost:3100/one',
      rootCause: 'Console errors: same message',
    });
    const right = finding({
      id: 'b',
      scanId: 'scan-2',
      fingerprint: 'console.error:http://localhost:3100/one',
      rootCause: 'Console errors: same message',
    });
    expect(findingGroupKey(left)).not.toBe(findingGroupKey(right));
  });

  it('normalizes page URLs without dropping the failed request destination', () => {
    expect(
      normalizeFindingText(
        'Failed requests on http://localhost:3100/scans/one: 409 http://localhost:3100/backend/scans',
        'http://localhost:3100/scans/one',
      ),
    ).toContain('localhost:3100/backend/scans');
  });
});
