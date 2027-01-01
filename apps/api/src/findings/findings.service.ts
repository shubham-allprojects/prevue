import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { type PaginatedResult } from '../common/pagination.js';
import { CompareFindingsDto } from './dto/compare-findings.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
import { FindingsQueryService } from './findings-query.service.js';
import {
  FindingsResponseService,
  type FindingFilterOptions,
  type FindingResponse,
  type FindingSummaryResponse,
} from './findings-response.service.js';
import { FindingsCancelledError, FindingsTimeoutError } from './findings.errors.js';
import {
  buildReproductionSteps,
  buildRootCause,
  classifyOutcome,
  classifySeverity,
  compareFingerprints,
  fingerprintFor,
  moduleForCheck,
  type FindingClass,
} from './intelligence.js';

export type { FindingFilterOptions, FindingResponse, FindingSummaryResponse };

const ACTIONABLE_OUTCOMES = new Set(['fail', 'error', 'potential_issue', 'untested']);
const UNTESTED_FINDING_CHECKS = new Set([
  'element.untested',
  'button.interaction',
  'link.visible_navigation',
  'form.required_validation',
  'input.interaction',
  'api.mutating_skipped',
]);

type FindingListItem = FindingResponse | FindingSummaryResponse;

@Injectable()
export class FindingsService {
  private cancelled = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scanControl: ScanControl,
    private readonly findingsQuery: FindingsQueryService,
    private readonly findingsResponse: FindingsResponseService,
  ) {}

  cancel(): void {
    this.cancelled = true;
  }

  async execute(
    scanId: string,
    executionTimeoutMs: number,
    onProgress?: (completed: number, total: number) => Promise<void>,
  ): Promise<void> {
    this.cancelled = this.scanControl.isCancelled();
    const startedAt = Date.now();
    this.assertActive(startedAt, executionTimeoutMs);

    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    await this.scanControl.checkpoint(scanId);
    await this.createFindingsFromResults(scanId);
    this.assertActive(startedAt, executionTimeoutMs);
    await this.scanControl.checkpoint(scanId);
    await this.normalizeFindings(scanId);
    this.assertActive(startedAt, executionTimeoutMs);
    await this.scanControl.checkpoint(scanId);
    await this.compareWithParent(scanId, scan.parentScanId);

    if (onProgress) {
      await onProgress(1, 1);
    }
  }

  async findAll(query: ListFindingsDto): Promise<FindingResponse[]> {
    return this.findingsQuery.findAll(query);
  }

  async list(query: ListFindingsDto): Promise<PaginatedResult<FindingListItem>> {
    return this.findingsQuery.list(query);
  }

  async filterOptions(scanId: string): Promise<FindingFilterOptions> {
    return this.findingsQuery.filterOptions(scanId);
  }

  async findOne(id: string): Promise<FindingResponse> {
    return this.findingsQuery.findOne(id);
  }

  async getEvidenceFile(
    findingId: string,
    evidenceId: string,
  ): Promise<{
    absolutePath: string;
    fileName: string;
    contentType: string;
    byteSize: number;
  }> {
    return this.findingsQuery.getEvidenceFile(findingId, evidenceId);
  }

  async compare(query: CompareFindingsDto): Promise<{
    scanId: string;
    baselineScanId: string;
    introduced: FindingResponse[];
    persistent: FindingResponse[];
    resolved: FindingResponse[];
    reopened: FindingResponse[];
  }> {
    return this.findingsQuery.compare(query);
  }

  private async createFindingsFromResults(scanId: string): Promise<void> {
    const results = await this.prisma.testResult.findMany({ where: { scanId } });
    const existing = await this.prisma.finding.findMany({ where: { scanId } });
    const existingFingerprints = new Set(existing.map((finding) => finding.fingerprint));
    const evidenceContext = await this.findingsResponse.loadScanEvidenceContext(scanId);

    for (const result of results) {
      if (!ACTIONABLE_OUTCOMES.has(result.outcome)) {
        continue;
      }
      if (result.outcome === 'untested' && !UNTESTED_FINDING_CHECKS.has(result.checkId)) {
        continue;
      }
      if (
        result.checkId === 'a11y.audit' ||
        result.checkId === 'perf.audit' ||
        result.checkId === 'sec.audit' ||
        result.checkId.startsWith('ai.')
      ) {
        continue;
      }
      const fingerprint = fingerprintFor(result.checkId, result.target);
      if (existingFingerprints.has(fingerprint)) {
        continue;
      }
      const evidence = await this.findingsResponse.matchEvidence(
        scanId,
        result.checkId,
        result.target,
        evidenceContext,
      );
      if (evidence.length === 0) {
        continue;
      }
      // A browser failure is reported only with a record of what was actually seen.
      if (
        result.outcome !== 'untested' &&
        moduleForCheck(result.checkId) === 'browser' &&
        !evidence.some((item) => this.findingsResponse.hasObservation(item))
      ) {
        continue;
      }

      const classification = classifyOutcome(result.outcome);
      try {
        await this.prisma.$transaction(async (tx) => {
          const finding = await tx.finding.create({
            data: {
              scanId,
              fingerprint,
              classification,
              module: moduleForCheck(result.checkId),
              severity: classifySeverity(result.checkId, classification),
              title: this.titleFor(result.checkId, result.target, classification),
              status: 'open',
            },
          });
          await this.attachEvidence(
            finding.id,
            evidence.map((item) => item.id),
            tx,
          );
        });
        existingFingerprints.add(fingerprint);
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
      }
    }
  }

  private async normalizeFindings(scanId: string): Promise<void> {
    const findings = await this.prisma.finding.findMany({
      where: { scanId },
      include: { evidence: true },
    });
    const results = await this.prisma.testResult.findMany({ where: { scanId } });
    const resultByFingerprint = new Map(
      results.map((result) => [fingerprintFor(result.checkId, result.target), result]),
    );
    const evidenceContext = await this.findingsResponse.loadScanEvidenceContext(scanId);

    for (const finding of findings) {
      if (finding.fingerprint.startsWith('ai.explore:')) {
        continue;
      }
      const [checkId, ...targetParts] = finding.fingerprint.split(':');
      const target = targetParts.join(':');
      const result = resultByFingerprint.get(finding.fingerprint);
      const classification = classifyOutcome(result?.outcome ?? 'fail', finding.classification);
      const matched = await this.findingsResponse.matchEvidence(
        scanId,
        checkId,
        target,
        evidenceContext,
      );
      await this.prisma.$transaction(async (tx) => {
        await this.attachEvidence(
          finding.id,
          matched.map((item) => item.id),
          tx,
        );
      });
      const attached = await this.prisma.evidence.findMany({ where: { findingId: finding.id } });
      // The recorded observation explains a finding best, so it comes first.
      const evidence = [
        ...attached.filter((item) => this.findingsResponse.hasObservation(item)),
        ...attached.filter((item) => !this.findingsResponse.hasObservation(item)),
      ];
      const facts = evidence.map((item) => this.findingsResponse.toFact(item));
      const rootCause = buildRootCause({
        checkId,
        target,
        classification,
        title: finding.title,
        evidence: facts,
      });
      const existingSteps = this.findingsResponse.readCorrelationSteps(evidence);
      await this.prisma.finding.update({
        where: { id: finding.id },
        data: {
          classification,
          severity: classifySeverity(
            checkId,
            classification,
            facts.map((item) => item.summary).join(' '),
          ),
          rootCause: rootCause.summary,
          evidenceNotes: JSON.stringify(rootCause.evidence),
          assumptions: JSON.stringify(rootCause.assumptions),
          reproductionSteps: JSON.stringify(
            buildReproductionSteps({
              checkId,
              target,
              routeUrl: target.startsWith('http') ? target.split('#')[0] : null,
              existingSteps,
            }),
          ),
        },
      });
    }
  }

  private async compareWithParent(scanId: string, parentScanId: string | null): Promise<void> {
    if (parentScanId === null) {
      await this.prisma.finding.updateMany({
        where: { scanId, status: { not: 'resolved' } },
        data: { comparison: 'introduced' },
      });
      return;
    }

    const current = await this.prisma.finding.findMany({ where: { scanId } });
    const parent = await this.prisma.finding.findMany({ where: { scanId: parentScanId } });
    const comparison = compareFingerprints(
      current
        .filter((finding) => finding.status !== 'resolved')
        .map((finding) => finding.fingerprint),
      parent.map((finding) => ({ fingerprint: finding.fingerprint, status: finding.status })),
    );

    for (const finding of current) {
      if (comparison.reopened.includes(finding.fingerprint)) {
        await this.prisma.finding.update({
          where: { id: finding.id },
          data: { status: 'reopened', comparison: 'introduced' },
        });
      } else if (comparison.persistent.includes(finding.fingerprint)) {
        await this.prisma.finding.update({
          where: { id: finding.id },
          data: { comparison: 'persistent' },
        });
      } else if (comparison.introduced.includes(finding.fingerprint)) {
        await this.prisma.finding.update({
          where: { id: finding.id },
          data: { comparison: 'introduced' },
        });
      }
    }

    for (const fingerprint of comparison.resolved) {
      const previous = parent.find((finding) => finding.fingerprint === fingerprint);
      if (previous === undefined) {
        continue;
      }
      await this.prisma.finding.update({
        where: { id: previous.id },
        data: { status: 'resolved' },
      });
      try {
        await this.prisma.finding.create({
          data: {
            scanId,
            fingerprint,
            classification: previous.classification,
            module: previous.module,
            severity: previous.severity,
            title: previous.title,
            status: 'resolved',
            comparison: 'resolved',
            rootCause: previous.rootCause,
            evidenceNotes: previous.evidenceNotes,
            assumptions: previous.assumptions,
            reproductionSteps: previous.reproductionSteps,
          },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
      }
    }
  }

  private async attachEvidence(
    findingId: string,
    evidenceIds: string[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    if (evidenceIds.length === 0) {
      return;
    }
    await db.evidence.updateMany({
      where: {
        id: { in: evidenceIds },
        OR: [{ findingId: null }, { findingId }],
      },
      data: { findingId },
    });
  }

  private titleFor(checkId: string, target: string, classification: FindingClass): string {
    if (classification === 'untested_area') {
      return `${checkId} was not tested for ${target}.`;
    }
    if (classification === 'potential_issue') {
      return `${checkId} reported a potential issue for ${target}.`;
    }
    return `${checkId} failed for ${target}.`;
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.cancelled || this.scanControl.isCancelled()) {
      throw new FindingsCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new FindingsTimeoutError();
    }
  }
}
