import { createMockData, recycledFixture } from './mock-data.ts';
import { handleFindingRoutes } from './mock-finding-routes.ts';
import { jsonResponse, paginate } from './mock-responses.ts';
import { handleScanRoutes } from './mock-scan-routes.ts';
import type {
  MockApplication,
  MockConfig,
  MockFinding,
  MockRecycledScan,
  MockResponse,
  MockScan,
} from './mock-types.ts';

export type {
  MockConfig,
  MockFinding,
  MockRecycledScan,
  MockResponse,
  MockScan,
} from './mock-types.ts';

export const MOCK_API_ORIGIN = 'http://127.0.0.1:3111';

export class MockPrevueApi {
  applications: MockApplication[] = [];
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
    const data = createMockData();
    this.applications = data.applications;
    this.scans = data.scans;
    this.findings = data.findings;
    this.recycled = data.recycled;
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
    if (config.recycledCount !== undefined) {
      this.recycled = Array.from({ length: config.recycledCount }, (_, index) =>
        recycledFixture(`recycled-${index + 1}`, `https://recycled-${index + 1}.example.com/`),
      );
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
        return jsonResponse({
          name: 'Shubham Parab',
          label: 'Owner: Shubham Parab',
          publicDemo: false,
          aiScanEnabled: true,
        });
      }
      if (method === 'GET' && pathname === '/applications') {
        return jsonResponse(paginate(this.applications, url.searchParams));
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
      const response =
        handleScanRoutes(this, method, pathname, url, rawBody) ??
        handleFindingRoutes(this, method, pathname, url);
      if (response) {
        return response;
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
