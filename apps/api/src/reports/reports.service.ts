import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FindingGroupingService } from '../findings/finding-grouping.service.js';
import { toGroupedResponse } from '../findings/finding-group-view.js';
import { FindingsService } from '../findings/findings.service.js';
import { readScanBrowser } from '../browser/scan-browser.js';
import { assessScanHealth } from '../scans/scan-health.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  RegressionTestingService,
  type RegressionSummary,
} from '../regression/regression.service.js';
import { renderReportHtml } from './html.js';
import { renderReportPdf } from './pdf.js';
import { assessReadiness, countOutcomes } from './readiness.js';
import { withPdfEvidenceImages } from './pdf-evidence.js';
import {
  curateDeveloperReport,
  serializeDeveloperReport,
} from './report-export.js';
import { toReportFinding, withEmbeddedScreenshots } from './report-finding-map.js';
import { buildReportModule, groupReportFindings, readReportLimits } from './report-modules.js';
import type { ReportModuleId, ScanReportResponse } from './report.types.js';

const MODULE_ORDER: ReportModuleId[] = [
  'discovery',
  'browser',
  'api',
  'cross_layer',
  'accessibility',
  'performance',
  'security',
  'regression',
];

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly findingsService: FindingsService,
    private readonly findingGrouping: FindingGroupingService,
    private readonly regressionService: RegressionTestingService,
  ) {}

  async generateAndStore(scanId: string): Promise<ScanReportResponse> {
    const report = await this.buildReport(scanId);
    await this.prisma.report.upsert({
      where: { scanId },
      update: {
        verdict: report.verdict,
        payload: JSON.stringify(report),
      },
      create: {
        scanId,
        verdict: report.verdict,
        payload: JSON.stringify(report),
      },
    });
    return report;
  }

  async getReport(scanId: string): Promise<ScanReportResponse> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    const stored = await this.prisma.report.findUnique({ where: { scanId } });
    if (stored !== null) {
      const parsed = JSON.parse(stored.payload) as Partial<ScanReportResponse>;
      if (
        parsed.modules !== undefined &&
        parsed.readiness !== undefined &&
        parsed.executiveSummary !== undefined &&
        parsed.handoffVersion === 9 &&
        typeof parsed.browser === 'string' &&
        parsed.health !== undefined &&
        parsed.findings?.every((finding) => typeof finding.source === 'string')
      ) {
        return parsed as ScanReportResponse;
      }
    }

    if (scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused') {
      throw new NotFoundException(`Report for scan ${scanId} was not found.`);
    }

    return this.generateAndStore(scanId);
  }

  async getHtml(scanId: string): Promise<string> {
    const { report, scannedAt } = await this.loadExportSource(scanId);
    return renderReportHtml(withEmbeddedScreenshots(report), { scannedAt });
  }

  async getJson(scanId: string): Promise<string> {
    const { report, scannedAt } = await this.loadExportSource(scanId);
    return serializeDeveloperReport(curateDeveloperReport(report, { scannedAt }));
  }

  async getPdf(scanId: string): Promise<Buffer> {
    try {
      const { report, scannedAt } = await this.loadExportSource(scanId);
      const scan = await this.prisma.scan.findUnique({
        where: { id: scanId },
        select: { standardScanId: true },
      });
      const scanIds = [scanId, scan?.standardScanId].filter((id): id is string => Boolean(id));
      const storedEvidence = await this.prisma.evidence.findMany({
        where: { scanId: { in: scanIds } },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          type: true,
          relativePath: true,
          sha256: true,
          contentType: true,
        },
      });
      const html = renderReportHtml(withPdfEvidenceImages(report, storedEvidence), { scannedAt });
      return await renderReportPdf(html);
    } catch (error) {
      this.logger.error(
        `The PDF report for scan ${scanId} failed. ${error instanceof Error ? error.message : ''}`,
      );
      throw new InternalServerErrorException('The PDF report could not be created.');
    }
  }

  private async loadExportSource(
    scanId: string,
  ): Promise<{ report: ScanReportResponse; scannedAt: string }> {
    const report = await this.getReport(scanId);
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      select: { finishedAt: true, startedAt: true, createdAt: true },
    });
    const scannedAt =
      scan?.finishedAt?.toISOString() ??
      scan?.startedAt?.toISOString() ??
      scan?.createdAt.toISOString() ??
      report.generatedAt;
    return { report, scannedAt };
  }

  private async buildReport(scanId: string): Promise<ScanReportResponse> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: {
        targetApplication: true,
        discoveredRoutes: true,
        discoveredElements: { include: { route: true } },
        testResults: true,
        evidence: true,
      },
    });
    if (scan === null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    const sourceScan =
      scan.standardScanId === null
        ? scan
        : ((await this.prisma.scan.findUnique({
            where: { id: scan.standardScanId },
            include: {
              targetApplication: true,
              discoveredRoutes: true,
              discoveredElements: { include: { route: true } },
              testResults: true,
              evidence: true,
            },
          })) ?? scan);

    const limits = readReportLimits(scan.configSnapshot);
    const findings = await this.findingsService.findAll({ scanId });
    const groupedFindings = this.findingGrouping.group(findings).map(toGroupedResponse);
    const reportFindings = groupedFindings.map((finding) => toReportFinding(finding));
    const health = assessScanHealth({
      status: scan.status,
      failureReason: scan.failureReason,
      groups: groupedFindings.map((finding) => ({
        severity: finding.severity,
        classification: finding.classification,
        occurrenceCount: finding.occurrenceCount ?? 1,
      })),
    });
    const regression = await this.loadRegression(sourceScan);
    const modules = MODULE_ORDER.map((id) => buildReportModule(id, sourceScan, regression));
    const checks = countOutcomes(sourceScan.testResults.map((result) => result.outcome));
    const uncoveredRoutes = sourceScan.discoveredRoutes
      .filter(
        (route) => !sourceScan.testResults.some((result) => result.target.includes(route.url)),
      )
      .map((route) => route.url);
    const untestedElements = sourceScan.testResults
      .filter((result) => result.checkId === 'element.untested' || result.outcome === 'untested')
      .filter((result) => result.checkId === 'element.untested')
      .map((result) => result.target);
    const untestedAreas = [
      ...modules
        .filter((module) => module.status === 'not_run')
        .map((module) => `${module.id} did not run`),
      ...sourceScan.testResults
        .filter((result) => result.outcome === 'untested' || result.outcome === 'skipped')
        .map((result) => `${result.checkId} ${result.target}`),
    ];
    const coverageLimited = sourceScan.discoveredRoutes.length >= limits.maxPages;
    const findingsMissingEvidence = reportFindings.filter(
      (finding) => finding.evidence.length === 0,
    ).length;
    const modulesNotRun =
      scan.status === 'completed'
        ? []
        : modules.filter((module) => module.status === 'not_run').map((module) => module.id);
    const readiness = assessReadiness({
      scanStatus: scan.status,
      failureReason: scan.failureReason,
      modulesNotRun,
      openFindings: reportFindings
        .filter((finding) => finding.status !== 'resolved')
        .map((finding) => ({
          severity: finding.severity,
          title: finding.title,
          fingerprint: finding.fingerprint,
        })),
      untestedChecks: checks.untested,
      potentialChecks: checks.potential,
      findingsMissingEvidence,
      coverageLimited,
    });

    const introduced =
      regression?.introduced.length ??
      reportFindings.filter((finding) => finding.comparison === 'introduced').length;
    const persistent =
      regression?.persistent.length ??
      reportFindings.filter((finding) => finding.comparison === 'persistent').length;
    const resolved =
      regression?.resolved.length ??
      reportFindings.filter((finding) => finding.comparison === 'resolved').length;
    const reopened =
      regression?.reopened.length ??
      reportFindings.filter((finding) => finding.status === 'reopened').length;

    const applicationName = scan.targetApplication.name;
    const applicationUrl = scan.targetApplication.baseUrl;
    const confirmedDefects = reportFindings.filter(
      (finding) => finding.classification === 'confirmed_defect' && finding.status !== 'resolved',
    ).length;
    const executiveSummary = {
      statement: `Scan ${scan.id} of ${applicationName} (${applicationUrl}) finished with status ${scan.status} and verdict ${readiness.verdict}. ${reportFindings.filter((finding) => finding.status !== 'resolved').length} open finding(s) were recorded, including ${confirmedDefects} confirmed defect(s). ${checks.untested} check(s) were untested and are not treated as passed.`,
      applicationName,
      applicationUrl,
      openFindings: reportFindings.filter((finding) => finding.status !== 'resolved').length,
      confirmedDefects,
      untestedChecks: checks.untested,
    };

    return {
      scanId: scan.id,
      applicationId: scan.targetApplicationId,
      applicationName,
      applicationUrl,
      scanStatus: scan.status,
      browser: readScanBrowser(scan.configSnapshot),
      failureReason: scan.failureReason,
      health,
      verdict: readiness.verdict,
      generatedAt: new Date().toISOString(),
      handoffVersion: 9,
      executiveSummary,
      counts: {
        routes: sourceScan.discoveredRoutes.length,
        elements: sourceScan.discoveredElements.length,
        testResults: sourceScan.testResults.length,
        findings: reportFindings.length,
        openFindings: reportFindings.filter((finding) => finding.status !== 'resolved').length,
        introduced,
        persistent,
        resolved,
        reopened,
        regressions: regression?.regressions.length ?? 0,
        expectedChanges: regression?.expectedChanges.length ?? 0,
      },
      checks,
      modules,
      findings: reportFindings,
      findingsBySeverity: groupReportFindings(reportFindings, (finding) => finding.severity),
      findingsByClassification: groupReportFindings(
        reportFindings,
        (finding) => finding.classification,
      ),
      coverage: {
        routes: sourceScan.discoveredRoutes.length,
        elements: sourceScan.discoveredElements.length,
        maxPages: limits.maxPages,
        maxDepth: limits.maxDepth,
        coverageLimited,
        uncoveredRoutes,
        untestedElements,
        untestedAreas,
      },
      regressionCounts: { introduced, persistent, resolved, reopened },
      regression: regression !== null && regression.baselineScanId !== null ? regression : null,
      readiness,
    };
  }

  private async loadRegression(scan: {
    id: string;
    status: string;
    currentStage: string | null;
  }): Promise<RegressionSummary | null> {
    if (
      scan.status !== 'completed' &&
      scan.currentStage !== 'regression' &&
      scan.currentStage !== 'intelligence'
    ) {
      return null;
    }
    try {
      return await this.regressionService.getSummary({ scanId: scan.id });
    } catch {
      return null;
    }
  }
}
