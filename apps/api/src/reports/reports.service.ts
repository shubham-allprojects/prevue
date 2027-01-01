import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import { resolveDiscoveryLimits } from '../discovery/discovery-limits.js';
import { FindingsService, type FindingResponse } from '../findings/findings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  RegressionTestingService,
  type RegressionSummary,
} from '../regression/regression.service.js';
import { renderReportHtml, type HtmlReportEvidence, type HtmlScanReport } from './html.js';
import { renderReportPdf } from './pdf.js';
import { assessReadiness, countOutcomes, emptyCheckCounts } from './readiness.js';
import type { ReportFinding, ReportModuleId, ScanReportResponse } from './report.types.js';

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
        parsed.handoffVersion === 3 &&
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
    return renderReportHtml(this.withEmbeddedScreenshots(await this.getReport(scanId)));
  }

  async getPdf(scanId: string): Promise<Buffer> {
    const html = await this.getHtml(scanId);
    try {
      return await renderReportPdf(html);
    } catch (error) {
      this.logger.error(
        `The PDF report for scan ${scanId} failed. ${error instanceof Error ? error.message : ''}`,
      );
      throw new InternalServerErrorException('The PDF report could not be created.');
    }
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

    const limits = this.readLimits(scan.configSnapshot);
    const findings = await this.findingsService.findAll({ scanId });
    const reportFindings = findings.map((finding) => this.toReportFinding(finding));
    const regression = await this.loadRegression(sourceScan);
    const modules = MODULE_ORDER.map((id) => this.buildModule(id, sourceScan, regression));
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
      failureReason: scan.failureReason,
      verdict: readiness.verdict,
      generatedAt: new Date().toISOString(),
      handoffVersion: 3,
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
      findingsBySeverity: this.groupFindings(reportFindings, (finding) => finding.severity),
      findingsByClassification: this.groupFindings(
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

  private buildModule(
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

    const results = scan.testResults.filter((result) => this.moduleForCheck(result.checkId) === id);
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

  private moduleForCheck(checkId: string): ReportModuleId {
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

  private toReportFinding(finding: FindingResponse): ReportFinding {
    return {
      id: finding.id,
      fingerprint: finding.fingerprint,
      title: finding.title,
      description: finding.description,
      severity: finding.severity,
      classification: finding.classification,
      status: finding.status,
      comparison: finding.comparison,
      module: finding.module,
      source: finding.source === 'ai' ? 'AI Discovered' : 'Standard Detection',
      affectedUrl: finding.affectedUrl,
      expectedBehavior: finding.expectedBehavior,
      actualBehavior: finding.actualBehavior,
      probableRootCause: finding.probableRootCause,
      suggestedFix: finding.suggestedFix,
      assumptions: finding.assumptions,
      evidenceNotes: finding.evidenceNotes,
      reproductionSteps: finding.reproductionSteps,
      evidence: finding.evidence.map((item) => ({
        id: item.id,
        type: item.type,
        relativePath: item.relativePath,
        sha256: item.sha256,
        contentType: item.contentType,
        available: item.available,
        fileUrl: item.fileUrl,
      })),
    };
  }

  private withEmbeddedScreenshots(report: ScanReportResponse): HtmlScanReport {
    return {
      ...report,
      findings: report.findings.map((finding) => ({
        ...finding,
        evidence: finding.evidence.map((item) => this.toHtmlEvidence(item)),
      })),
    };
  }

  private toHtmlEvidence(item: ReportFinding['evidence'][number]): HtmlReportEvidence {
    const stored = resolveStoredEvidenceFile(item.relativePath);
    const available = stored !== null;
    if (
      !available ||
      stored === null ||
      stored.byteSize > 2 * 1024 * 1024 ||
      !(item.contentType ?? '').startsWith('image/')
    ) {
      return { ...item, available };
    }

    const contents = readFileSync(stored.absolutePath);
    return {
      ...item,
      available: true,
      previewDataUri: `data:${item.contentType};base64,${contents.toString('base64')}`,
    };
  }

  private groupFindings(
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

  private readLimits(configSnapshot: string): { maxPages: number; maxDepth: number } {
    try {
      return resolveDiscoveryLimits(
        JSON.parse(configSnapshot) as { maxPages?: number; maxDepth?: number },
      );
    } catch {
      return resolveDiscoveryLimits();
    }
  }
}
