import type { MockPrevueApi } from './mock-api.ts';
import { jsonResponse, paginate } from './mock-responses.ts';
import type { MockResponse } from './mock-types.ts';

// Returns null when the request is not a finding or evidence route.
export function handleFindingRoutes(
  api: MockPrevueApi,
  method: string,
  pathname: string,
  url: URL,
): MockResponse | null {
  if (method === 'GET' && pathname === '/findings/filter-options') {
    const scanId = url.searchParams.get('scanId');
    const severities = [
      ...new Set(
        api.findings.filter((item) => item.scanId === scanId).map((item) => item.severity),
      ),
    ];
    return jsonResponse({ severities, statuses: ['open'], modules: ['browser'] });
  }

  if (method === 'GET' && pathname === '/findings') {
    if (api.failFindings) {
      return jsonResponse({ message: 'Unable to load problems.' }, 503);
    }
    const scanId = url.searchParams.get('scanId');
    const query = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const severity = url.searchParams.get('severity');
    const filtered = api.findings.filter((finding) => {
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
      body: api.evidenceBody,
    };
  }

  const findingMatch = pathname.match(/^\/findings\/([^/]+)$/);
  if (method === 'GET' && findingMatch) {
    const finding = api.findings.find((item) => item.id === findingMatch[1]);
    if (!finding) {
      return jsonResponse({ message: 'Finding was not found.' }, 404);
    }
    return jsonResponse(finding);
  }

  return null;
}
