import type { MockPrevueApi } from './mock-api.ts';
import { scanFixture } from './mock-data.ts';
import { jsonResponse, paginate } from './mock-responses.ts';
import type { MockResponse, MockScan } from './mock-types.ts';

// Changes whenever the set of recycled scans changes, like the real API.
function recycleBinVersion(api: MockPrevueApi): string {
  return api.recycled.map((scan) => scan.id).join(',');
}

// Returns null when the request is not a scan or Recycle Bin route.
export function handleScanRoutes(
  api: MockPrevueApi,
  method: string,
  pathname: string,
  url: URL,
  rawBody: string,
): MockResponse | null {
  if (method === 'GET' && pathname === '/scans/recycle-bin/count') {
    if (api.failRecycleBin) {
      return jsonResponse({ message: 'Recycle bin is unavailable.' }, 503);
    }
    return jsonResponse({ total: api.recycled.length, version: recycleBinVersion(api) });
  }
  if (method === 'GET' && pathname === '/scans/recycle-bin') {
    if (api.failRecycleBin) {
      return jsonResponse({ message: 'Recycle bin is unavailable.' }, 503);
    }
    return jsonResponse({
      ...paginate(api.recycled, url.searchParams),
      version: recycleBinVersion(api),
    });
  }
  if (method === 'GET' && pathname === '/scans') {
    if (api.failScansList) {
      return jsonResponse({ message: 'Unable to load previous scans.' }, 503);
    }
    const page = paginate(api.scans, url.searchParams);
    return jsonResponse({
      ...page,
      hasActiveScan: api.scans.some(
        (scan) => scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused',
      ),
    });
  }
  if (method === 'POST' && pathname === '/scans') {
    const body = JSON.parse(rawBody || '{}') as {
      applicationId: string;
      mode?: 'standard' | 'ai_advanced';
    };
    const application = api.applications.find((item) => item.id === body.applicationId);
    const created = scanFixture({
      id: `scan-created-${api.scans.length + 1}`,
      applicationId: body.applicationId,
      applicationUrl: application?.baseUrl ?? 'https://example.com/',
      status: 'queued',
      currentStage: 'queued',
      progressPercent: 0,
      finishedAt: null,
      mode: body.mode === 'ai_advanced' ? 'ai_advanced' : 'standard',
      problemCount: 0,
    });
    api.createdScanMode = created.mode;
    api.scans.unshift(created);
    return jsonResponse({ ...withActiveScan(api, created), routes: [], testResults: [] }, 201);
  }

  const scanAction = pathname.match(/^\/scans\/([^/]+)\/(pause|resume|cancel|retry|restore)$/);
  if (method === 'POST' && scanAction) {
    const scanId = scanAction[1] ?? '';
    const action = scanAction[2] ?? '';
    if (action === 'restore') {
      const recycled = api.recycled.find((item) => item.id === scanId);
      if (!recycled) {
        return jsonResponse({ message: 'Scan was not found.' }, 404);
      }
      api.recycled = api.recycled.filter((item) => item.id !== scanId);
      const restored = { ...recycled, restoredAt: new Date().toISOString() };
      api.scans = api.scans.filter((item) => item.id !== scanId);
      api.scans.unshift(restored);
      return jsonResponse(withActiveScan(api, restored));
    }
    const scan = api.scans.find((item) => item.id === scanId);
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
    return jsonResponse({ ...withActiveScan(api, scan), routes: [], testResults: [] });
  }

  const report = pathname.match(/^\/scans\/[^/]+\/report\.(html|pdf|json)$/);
  if (method === 'GET' && report) {
    return {
      status: 200,
      contentType: 'application/octet-stream',
      body: `mock ${report[1]} report`,
    };
  }

  const scanMatch = pathname.match(/^\/scans\/([^/]+)$/);
  if (method === 'GET' && scanMatch) {
    if (api.failScanStatus) {
      return jsonResponse({ message: 'Unable to load scan.' }, 503);
    }
    const scan = api.scans.find((item) => item.id === scanMatch[1]);
    if (!scan) {
      return jsonResponse({ message: 'Scan was not found.' }, 404);
    }
    return jsonResponse(withActiveScan(api, scan));
  }

  return null;
}

function withActiveScan(api: MockPrevueApi, scan: MockScan): MockScan & { hasActiveScan: boolean } {
  return {
    ...scan,
    hasActiveScan: api.scans.some(
      (item) => item.status === 'queued' || item.status === 'running' || item.status === 'paused',
    ),
  };
}
