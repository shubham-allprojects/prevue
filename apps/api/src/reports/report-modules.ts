import { resolveDiscoveryLimits } from '../discovery/discovery-limits.js';
import type { RegressionSummary } from '../regression/regression.service.js';
import { countOutcomes, emptyCheckCounts } from './readiness.js';
import type { ReportFinding, ReportModuleId, ScanReportResponse } from './report.types.js';

export function buildReportModule(
  id: ReportModuleId,
  scan: {
    status: string;
    discoveredRoutes: unknown[];
    testResults: Array<{ checkId: string; target: string; outcome: string }>;
  },
  regression: RegressionSummary | null,
): ScanReportResponse['modules'][number] {
  if (id === 'discovery') {
    return {
      id,
      status:
        scan.discoveredRoutes.length > 0 || scan.status === 'completed' ? 'completed' : 'not_run',
      checks: emptyCheckCounts(),
      untested: [],
    };
  }
  if (id === 'regression') {
    return {
      id,
      status: regression !== null || scan.status === 'completed' ? 'completed' : 'not_run',
      checks: emptyCheckCounts(),
      untested: [],
    };
  }

  const results = scan.testResults.filter((result) => moduleForCheck(result.checkId) === id);
  const status =
    results.length > 0
      ? scan.status === 'completed'
        ? 'completed'
        : 'partial'
      : scan.status === 'completed'
        ? 'completed'
        : 'not_run';
  return {
    id,
    status,
    checks: countOutcomes(results.map((result) => result.outcome)),
    untested: results
      .filter((result) => result.outcome === 'untested' || result.outcome === 'skipped')
      .map((result) => ({
        checkId: result.checkId,
        target: result.target,
        outcome: result.outcome,
      })),
  };
}

export function moduleForCheck(checkId: string): ReportModuleId {
  if (checkId.startsWith('api.')) {
    return 'api';
  }
  if (checkId.startsWith('flow.')) {
    return 'cross_layer';
  }
  if (checkId.startsWith('a11y.')) {
    return 'accessibility';
  }
  if (checkId.startsWith('perf.')) {
    return 'performance';
  }
  if (checkId.startsWith('sec.')) {
    return 'security';
  }
  return 'browser';
}

export function groupReportFindings(
  findings: ReportFinding[],
  keyFor: (finding: ReportFinding) => string,
): Record<string, ReportFinding[]> {
  const grouped: Record<string, ReportFinding[]> = {};
  for (const finding of findings) {
    const key = keyFor(finding);
    grouped[key] = grouped[key] ?? [];
    grouped[key].push(finding);
  }
  return grouped;
}

export function readReportLimits(configSnapshot: string): { maxPages: number; maxDepth: number } {
  try {
    return resolveDiscoveryLimits(
      JSON.parse(configSnapshot) as { maxPages?: number; maxDepth?: number },
    );
  } catch {
    return resolveDiscoveryLimits();
  }
}
