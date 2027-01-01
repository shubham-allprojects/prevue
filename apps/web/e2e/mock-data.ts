import type { MockApplication, MockFinding, MockRecycledScan, MockScan } from './mock-types.ts';

export function createMockData() {
  const now = '2026-12-31T10:00:00.000Z';
  const applications: MockApplication[] = [
    {
      id: 'app-1',
      name: 'example.com',
      baseUrl: 'https://example.com/',
      apiBaseUrl: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const scans: MockScan[] = Array.from({ length: 11 }, (_, index) => {
    const n = index + 1;
    return scanFixture({
      id: `scan-${n}`,
      applicationUrl: n === 1 ? 'https://example.com/' : `https://app-${n}.example.com/`,
      problemCount: n === 1 ? 3 : 0,
      status: n === 2 ? 'running' : n === 3 ? 'failed' : 'completed',
      currentStage: n === 2 ? 'browser' : 'completed',
      progressPercent: n === 2 ? 40 : 100,
      failureReason: n === 3 ? 'The scan could not finish.' : null,
      mode: n === 4 ? 'ai_advanced' : 'standard',
      finishedAt: n === 2 ? null : now,
    });
  });
  const findings: MockFinding[] = [
    findingFixture({
      id: 'finding-high',
      title: 'Missing page heading',
      severity: 'high',
      affectedUrl: 'https://example.com/',
    }),
    findingFixture({
      id: 'finding-medium',
      title: 'Low colour contrast',
      severity: 'medium',
      affectedUrl: 'https://example.com/about',
    }),
    findingFixture({
      id: 'finding-low',
      title: 'Image missing alternative text',
      severity: 'low',
      affectedUrl: 'https://example.com/contact',
    }),
  ];
  const recycled = [recycledFixture('scan-recycled', 'https://archived.example.com/')];
  return { applications, scans, findings, recycled };
}

export function recycledFixture(id: string, applicationUrl: string): MockRecycledScan {
  return {
    ...scanFixture({ id, applicationUrl, problemCount: 1 }),
    deletedAt: '2026-12-31T10:00:00.000Z',
    purgeAfter: '2999-01-01T00:00:00.000Z',
    restorable: true,
  };
}

export function scanFixture(overrides: Partial<MockScan> & Pick<MockScan, 'id'>): MockScan {
  const now = '2026-12-31T10:00:00.000Z';
  const startedAt = '2026-12-31T09:55:00.000Z';
  return {
    applicationId: 'app-1',
    applicationUrl: 'https://example.com/',
    problemCount: 0,
    status: 'completed',
    currentStage: 'completed',
    progressPercent: 100,
    failureReason: null,
    startedAt,
    finishedAt: now,
    createdAt: now,
    updatedAt: now,
    restoredAt: null,
    mode: 'standard',
    retryable: true,
    ...overrides,
  };
}

function findingFixture(
  overrides: Partial<MockFinding> & Pick<MockFinding, 'id' | 'title' | 'severity'>,
): MockFinding {
  const now = '2026-12-31T10:00:00.000Z';
  return {
    scanId: 'scan-1',
    applicationId: 'app-1',
    fingerprint: overrides.id,
    classification: 'confirmed',
    module: 'browser',
    source: 'standard',
    status: 'open',
    comparison: null,
    description: `${overrides.title} was detected on the scanned page.`,
    affectedUrl: 'https://example.com/',
    expectedBehavior: 'The page should meet the expected check.',
    actualBehavior: 'The page did not meet the expected check.',
    suggestedFix: 'Update the page markup and scan again.',
    rootCause: null,
    evidenceNotes: ['Captured during browser testing.'],
    reproductionSteps: ['Open the affected URL.', 'Inspect the reported element.'],
    createdAt: now,
    updatedAt: now,
    evidence: [
      {
        id: `${overrides.id}-evidence`,
        type: 'network',
        relativePath: `${overrides.id}.json`,
        sha256: 'abc123',
        byteSize: 12,
        contentType: 'application/json',
        redacted: false,
        available: true,
      },
    ],
    ...overrides,
  };
}
