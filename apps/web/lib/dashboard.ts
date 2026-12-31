import { apiGet } from '@/lib/api';
import type { Application, Finding, ScanReport, ScanSummary } from '@/lib/api-types';
import { isOpenFinding, isTerminalScan } from '@/lib/format';

export type DashboardScanRow = {
  scan: ScanSummary;
  application: Application | undefined;
  findingsCount: number | null;
  readiness: string | null;
};

export type CoverageRow = {
  id: string;
  label: string;
  percent: number | null;
};

export type DashboardData = {
  applications: Application[];
  scans: ScanSummary[];
  findings: Finding[];
  openFindings: Finding[];
  recentScans: DashboardScanRow[];
  latestFindings: Finding[];
  severityCounts: Record<string, number>;
  overallFindingsCount: number;
  readyApplications: number;
  introducedSinceLastScan: number | null;
  coverage: CoverageRow[];
  latestScanId: string | null;
};

const COVERAGE_MODULES = [
  { id: 'browser', label: 'Browser Testing' },
  { id: 'api', label: 'API Verification' },
  { id: 'accessibility', label: 'Accessibility' },
  { id: 'performance', label: 'Performance' },
  { id: 'security', label: 'Security' },
] as const;

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'informational'] as const;

async function fetchReport(scanId: string): Promise<ScanReport | null> {
  try {
    return await apiGet<ScanReport>(`/scans/${scanId}/report`);
  } catch {
    return null;
  }
}

export async function fetchDashboardData(): Promise<DashboardData> {
  const [applications, scans, findings] = await Promise.all([
    apiGet<Application[]>('/applications'),
    apiGet<ScanSummary[]>('/scans'),
    apiGet<Finding[]>('/findings'),
  ]);

  const applicationMap = new Map(applications.map((application) => [application.id, application]));
  const openFindings = findings.filter((finding) => isOpenFinding(finding.status));
  const latestScan = scans[0] ?? null;

  const latestTerminalByApp = new Map<string, ScanSummary>();
  for (const scan of scans) {
    if (!latestTerminalByApp.has(scan.applicationId) && isTerminalScan(scan.status)) {
      latestTerminalByApp.set(scan.applicationId, scan);
    }
  }

  const reportScanIds = [
    ...new Set(
      [...scans.slice(0, 5), ...latestTerminalByApp.values(), latestScan]
        .filter((scan): scan is ScanSummary => scan !== null && isTerminalScan(scan.status))
        .map((scan) => scan.id),
    ),
  ];

  const reports = await Promise.all(reportScanIds.map((scanId) => fetchReport(scanId)));
  const reportMap = new Map(
    reports
      .filter((report): report is ScanReport => report !== null)
      .map((report) => [report.scanId, report]),
  );

  const findingsByScan = new Map<string, number>();
  for (const finding of findings) {
    findingsByScan.set(finding.scanId, (findingsByScan.get(finding.scanId) ?? 0) + 1);
  }

  const recentScans = scans.slice(0, 5).map((scan) => {
    const report = reportMap.get(scan.id);
    return {
      scan,
      application: applicationMap.get(scan.applicationId),
      findingsCount: report?.counts.findings ?? findingsByScan.get(scan.id) ?? 0,
      readiness: report?.readiness.verdict ?? null,
    };
  });

  const severityCounts = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0])) as Record<
    string,
    number
  >;
  for (const finding of findings) {
    severityCounts[finding.severity] = (severityCounts[finding.severity] ?? 0) + 1;
  }

  let readyApplications = 0;
  for (const scan of latestTerminalByApp.values()) {
    if (reportMap.get(scan.id)?.readiness.verdict === 'ready') {
      readyApplications += 1;
    }
  }

  const latestReport =
    latestScan && isTerminalScan(latestScan.status) ? reportMap.get(latestScan.id) : null;
  const coverageSource =
    latestReport ??
    [...latestTerminalByApp.values()]
      .map((scan) => reportMap.get(scan.id))
      .find((report): report is ScanReport => report !== undefined) ??
    null;

  const coverage = COVERAGE_MODULES.map((module) => {
    const match = coverageSource?.modules.find((item) => item.id === module.id);
    if (!match || match.checks.total === 0) {
      return { id: module.id, label: module.label, percent: null };
    }

    return {
      id: module.id,
      label: module.label,
      percent: Math.round((match.checks.passed / match.checks.total) * 100),
    };
  });

  return {
    applications,
    scans,
    findings,
    openFindings,
    recentScans,
    latestFindings: [...findings]
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, 5),
    severityCounts,
    overallFindingsCount: findings.length,
    readyApplications,
    introducedSinceLastScan: latestReport?.counts.introduced ?? null,
    coverage,
    latestScanId: latestScan?.id ?? null,
  };
}
