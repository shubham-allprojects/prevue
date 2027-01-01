export const MOCK_API_ORIGIN = 'http://127.0.0.1:3111';

export type MockScan = {
  id: string;
  applicationId: string;
  applicationUrl: string;
  problemCount: number;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  mode: 'standard' | 'ai_advanced';
  retryable?: boolean;
};

export type MockFinding = {
  id: string;
  scanId: string;
  applicationId: string;
  fingerprint: string;
  classification: string;
  module: string;
  source: 'standard' | 'ai';
  severity: string;
  title: string;
  status: string;
  comparison: string | null;
  description: string;
  affectedUrl: string | null;
  expectedBehavior: string;
  actualBehavior: string;
  suggestedFix: string | null;
  rootCause: string | null;
  evidenceNotes: string[];
  reproductionSteps: string[];
  createdAt: string;
  updatedAt: string;
  evidence: Array<{
    id: string;
    type: string;
    relativePath: string;
    sha256: string;
    byteSize: number;
    contentType: string;
    redacted: boolean;
    available: boolean;
  }>;
};

export type MockRecycledScan = MockScan & {
  deletedAt: string;
  purgeAfter: string;
  restorable: boolean;
};

type JsonBody = Record<string, unknown> | unknown[] | null;

export type MockResponse = {
  status: number;
  contentType: string;
  body: string;
};

export type MockConfig = {
  delayMs?: number;
  failScansList?: boolean;
  failScanStatus?: boolean;
  failFindings?: boolean;
  failRecycleBin?: boolean;
};

export class MockPrevueApi {
  applications: Array<{
    id: string;
    name: string;
    baseUrl: string;
    apiBaseUrl: string | null;
    createdAt: string;
    updatedAt: string;
  }> = [];
  scans: MockScan[] = [];
  findings: MockFinding[] = [];
  recycled: MockRecycledScan[] = [];
  createdScanMode: 'standard' | 'ai_advanced' | null = null;
  delayMs = 0;
  failScansList = false;
  failScanStatus = false;
  failFindings = false;
  failRecycleBin = false;
  evidenceBody = '{"ok":true}';

  constructor() {
    this.seed();
  }

  seed(): void {
    const now = '2026-12-31T10:00:00.000Z';
    this.applications = [
      {
        id: 'app-1',
        name: 'example.com',
        baseUrl: 'https://example.com/',
        apiBaseUrl: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
    this.scans = Array.from({ length: 11 }, (_, index) => {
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
    this.findings = [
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
    this.recycled = [
      {
        ...scanFixture({
          id: 'scan-recycled',
          applicationUrl: 'https://archived.example.com/',
          problemCount: 1,
        }),
        deletedAt: now,
        purgeAfter: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        restorable: true,
      },
    ];
  }

  reset(): void {
    this.delayMs = 0;
    this.failScansList = false;
    this.failScanStatus = false;
    this.failFindings = false;
    this.failRecycleBin = false;
    this.createdScanMode = null;
    this.evidenceBody = '{"ok":true}';
    this.seed();
  }

  configure(config: MockConfig): void {
    if (config.delayMs !== undefined) {
      this.delayMs = config.delayMs;
    }
    if (config.failScansList !== undefined) {
      this.failScansList = config.failScansList;
    }
    if (config.failScanStatus !== undefined) {
      this.failScanStatus = config.failScanStatus;
    }
    if (config.failFindings !== undefined) {
      this.failFindings = config.failFindings;
    }
    if (config.failRecycleBin !== undefined) {
      this.failRecycleBin = config.failRecycleBin;
    }
  }

  async handle(method: string, rawUrl: string, rawBody: string): Promise<MockResponse> {
    const url = new URL(rawUrl, MOCK_API_ORIGIN);
    const pathname = url.pathname.replace(/^\/backend/, '') || '/';

    if (method === 'GET' && pathname === '/__mock/health') {
      return jsonResponse({ ok: true });
    }
    if (method === 'POST' && pathname === '/__mock/reset') {
      this.reset();
      return jsonResponse({ ok: true });
    }
    if (method === 'POST' && pathname === '/__mock/config') {
      this.configure(rawBody ? (JSON.parse(rawBody) as MockConfig) : {});
      return jsonResponse({ ok: true });
    }
    if (method === 'GET' && pathname === '/__mock/state') {
      return jsonResponse({ createdScanMode: this.createdScanMode });
    }

    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }

    try {
      if (method === 'GET' && pathname === '/owner') {
        return jsonResponse({ name: 'Shubham Parab', label: 'Shubham Parab' });
      }
      if (method === 'GET' && pathname === '/applications') {
        return jsonResponse(this.applications);
      }
      if (method === 'POST' && pathname === '/applications') {
        const body = JSON.parse(rawBody || '{}') as { name: string; baseUrl: string };
        const created = {
          id: `app-${this.applications.length + 1}`,
          name: body.name,
          baseUrl: body.baseUrl,
          apiBaseUrl: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        this.applications.push(created);
        return jsonResponse(created, 201);
      }
      if (method === 'GET' && pathname === '/scans/recycle-bin') {
        if (this.failRecycleBin) {
          return jsonResponse({ message: 'Recycle bin is unavailable.' }, 503);
        }
        return jsonResponse(paginate(this.recycled, url.searchParams));
      }
      if (method === 'GET' && pathname === '/scans') {
        if (this.failScansList) {
          return jsonResponse({ message: 'Unable to load previous scans.' }, 503);
        }
        const page = paginate(this.scans, url.searchParams);
        return jsonResponse({
          ...page,
          hasActiveScan: this.scans.some((scan) =>
            scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused',
          ),
        });
      }
      if (method === 'POST' && pathname === '/scans') {
        const body = JSON.parse(rawBody || '{}') as {
          applicationId: string;
          mode?: 'standard' | 'ai_advanced';
        };
        const application = this.applications.find((item) => item.id === body.applicationId);
        const created = scanFixture({
          id: `scan-created-${this.scans.length + 1}`,
          applicationId: body.applicationId,
          applicationUrl: application?.baseUrl ?? 'https://example.com/',
          status: 'queued',
          currentStage: 'queued',
          progressPercent: 0,
          finishedAt: null,
          mode: body.mode === 'ai_advanced' ? 'ai_advanced' : 'standard',
          problemCount: 0,
        });
        this.createdScanMode = created.mode;
        this.scans.unshift(created);
        return jsonResponse({ ...created, routes: [], testResults: [] }, 201);
      }

      const scanAction = pathname.match(/^\/scans\/([^/]+)\/(pause|resume|cancel|retry|restore)$/);
      if (method === 'POST' && scanAction) {
        const scanId = scanAction[1] ?? '';
        const action = scanAction[2] ?? '';
        if (action === 'restore') {
          const recycled = this.recycled.find((item) => item.id === scanId);
          if (!recycled) {
            return jsonResponse({ message: 'Scan was not found.' }, 404);
          }
          this.recycled = this.recycled.filter((item) => item.id !== scanId);
          const restored = { ...recycled };
          this.scans.unshift(restored);
          return jsonResponse(restored);
        }
        const scan = this.scans.find((item) => item.id === scanId);
        if (!scan) {
          return jsonResponse({ message: 'Scan was not found.' }, 404);
        }
        if (action === 'pause') {
          scan.status = 'paused';
          scan.currentStage = 'browser';
        } else if (action === 'resume') {
          scan.status = 'running';
          scan.currentStage = 'browser';
        } else if (action === 'cancel') {
          scan.status = 'cancelled';
          scan.currentStage = 'cancelled';
          scan.progressPercent = 40;
          scan.finishedAt = new Date().toISOString();
        } else if (action === 'retry') {
          scan.status = 'queued';
          scan.currentStage = 'queued';
          scan.progressPercent = 0;
          scan.failureReason = null;
          scan.finishedAt = null;
        }
        scan.updatedAt = new Date().toISOString();
        return jsonResponse({ ...scan, routes: [], testResults: [] });
      }

      const scanMatch = pathname.match(/^\/scans\/([^/]+)$/);
      if (method === 'GET' && scanMatch) {
        if (this.failScanStatus) {
          return jsonResponse({ message: 'Unable to load scan.' }, 503);
        }
        const scan = this.scans.find((item) => item.id === scanMatch[1]);
        if (!scan) {
          return jsonResponse({ message: 'Scan was not found.' }, 404);
        }
        return jsonResponse(scan);
      }

      if (method === 'GET' && pathname === '/findings/filter-options') {
        const scanId = url.searchParams.get('scanId');
        const severities = [
          ...new Set(this.findings.filter((item) => item.scanId === scanId).map((item) => item.severity)),
        ];
        return jsonResponse({ severities, statuses: ['open'], modules: ['browser'] });
      }

      if (method === 'GET' && pathname === '/findings') {
        if (this.failFindings) {
          return jsonResponse({ message: 'Unable to load problems.' }, 503);
        }
        const scanId = url.searchParams.get('scanId');
        const query = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const severity = url.searchParams.get('severity');
        const filtered = this.findings.filter((finding) => {
          if (finding.scanId !== scanId) {
            return false;
          }
          if (severity && finding.severity !== severity) {
            return false;
          }
          if (!query) {
            return true;
          }
          return (
            finding.title.toLowerCase().includes(query) ||
            (finding.affectedUrl ?? '').toLowerCase().includes(query)
          );
        });
        return jsonResponse(paginate(filtered, url.searchParams));
      }

      const evidenceFile = pathname.match(/^\/findings\/([^/]+)\/evidence\/([^/]+)\/file$/);
      if (method === 'GET' && evidenceFile) {
        return {
          status: 200,
          contentType: 'application/json',
          body: this.evidenceBody,
        };
      }

      const findingMatch = pathname.match(/^\/findings\/([^/]+)$/);
      if (method === 'GET' && findingMatch) {
        const finding = this.findings.find((item) => item.id === findingMatch[1]);
        if (!finding) {
          return jsonResponse({ message: 'Finding was not found.' }, 404);
        }
        return jsonResponse(finding);
      }

      return jsonResponse({ message: `Unhandled mock route ${method} ${pathname}` }, 404);
    } catch (error) {
      return jsonResponse(
        { message: error instanceof Error ? error.message : 'Mock API failed.' },
        500,
      );
    }
  }
}

function scanFixture(overrides: Partial<MockScan> & Pick<MockScan, 'id'>): MockScan {
  const now = '2026-12-31T10:00:00.000Z';
  return {
    applicationId: 'app-1',
    applicationUrl: 'https://example.com/',
    problemCount: 0,
    status: 'completed',
    currentStage: 'completed',
    progressPercent: 100,
    failureReason: null,
    startedAt: now,
    finishedAt: now,
    createdAt: now,
    updatedAt: now,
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

function paginate<T>(items: T[], search: URLSearchParams): { items: T[]; page: number; limit: number; total: number } {
  const page = Math.max(1, Number(search.get('page') ?? '1') || 1);
  const limit = Math.max(1, Number(search.get('limit') ?? '10') || 10);
  const start = (page - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    page,
    limit,
    total: items.length,
  };
}

function jsonResponse(body: JsonBody, status = 200): MockResponse {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  };
}
