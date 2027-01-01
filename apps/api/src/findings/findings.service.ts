import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import {
  Prisma,
  type FindingComparison,
  type FindingModule,
  type FindingSeverity,
  type FindingStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';
import { redactSecrets } from '../security/redact.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { resolvePagination, wantsPagination, type PaginatedResult } from '../common/pagination.js';
import { CompareFindingsDto } from './dto/compare-findings.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
import { UpdateFindingDto } from './dto/update-finding.dto.js';
import {
  FINDING_MODULE_ORDER,
  FINDING_SEVERITY_ORDER,
  FINDING_STATUS_ORDER,
  findingSearchNeedles,
  findingSearchWhere,
  sortKnownValues,
} from './findings-list-query.js';
import { FindingsCancelledError, FindingsTimeoutError } from './findings.errors.js';
import {
  buildReproductionSteps,
  buildRootCause,
  classifyOutcome,
  classifySeverity,
  compareFingerprints,
  fingerprintFor,
  moduleForCheck,
  type EvidenceFact,
  type FindingClass,
} from './intelligence.js';
import { evidenceMatchesFinding, relatedEvidencePaths } from './evidence-match.js';
import { buildFindingHandoff, findingAffectedUrl, splitFingerprint } from './handoff.js';

const ACTIONABLE_OUTCOMES = new Set(['fail', 'error', 'potential_issue', 'untested']);
const UNTESTED_FINDING_CHECKS = new Set([
  'element.untested',
  'button.interaction',
  'link.visible_navigation',
  'form.required_validation',
  'input.interaction',
  'api.mutating_skipped',
]);

export type FindingResponse = {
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
  probableRootCause: string;
  suggestedFix: string | null;
  rootCause: string | null;
  evidenceNotes: string[];
  assumptions: string[];
  reproductionSteps: string[];
  createdAt: Date;
  updatedAt: Date;
  evidence: Array<{
    id: string;
    type: string;
    relativePath: string;
    sha256: string;
    byteSize: number;
    contentType: string;
    redacted: boolean;
    createdAt: Date;
    available: boolean;
    fileUrl: string;
  }>;
};

export type FindingFilterOptions = {
  severities: string[];
  statuses: string[];
  modules: string[];
};

export type FindingSummaryResponse = {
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
  affectedUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type FindingListItem = FindingResponse | FindingSummaryResponse;

type FindingReadContext = {
  evidenceByScan: Map<
    string,
    Array<{
      id: string;
      type: string;
      relativePath: string;
      sha256: string;
      byteSize: number;
      contentType: string;
      redacted: boolean;
      createdAt: Date;
    }>
  >;
  discoveredUrlByKey: Map<string, string | null>;
  jsonByPath: Map<string, Record<string, unknown> | null>;
  availableByPath: Map<string, boolean>;
};

@Injectable()
export class FindingsService {
  private cancelled = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scanControl: ScanControl,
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
    const findings = await this.loadFindingRows(query);
    return this.toFindingListResponses(query, findings);
  }

  private async findSummary(query: ListFindingsDto): Promise<FindingSummaryResponse[]> {
    const findings = await this.loadFindingSummaryRows(query);
    return this.toSummaryResponses(findings);
  }

  async list(
    query: ListFindingsDto,
  ): Promise<FindingListItem[] | PaginatedResult<FindingListItem>> {
    if (!wantsPagination(query)) {
      return query.view === 'summary' ? this.findSummary(query) : this.findAll(query);
    }

    const where = await this.buildFindingListWhere(query);
    const { page, limit, skip } = resolvePagination(query);
    if (query.view === 'summary') {
      const [total, findings] = await Promise.all([
        this.prisma.finding.count({ where }),
        this.loadFindingSummaryRows(query, { skip, take: limit, where }),
      ]);
      return {
        items: await this.toSummaryResponses(findings),
        page,
        limit,
        total,
      };
    }

    const [total, findings] = await Promise.all([
      this.prisma.finding.count({ where }),
      this.loadFindingRows(query, { skip, take: limit, where }),
    ]);

    return {
      items: await this.toFindingListResponses(query, findings),
      page,
      limit,
      total,
    };
  }

  async filterOptions(scanId: string): Promise<FindingFilterOptions> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      select: { id: true, deletedAt: true, standardScanId: true },
    });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    const scanIds = scan.standardScanId ? [scan.id, scan.standardScanId] : [scan.id];
    const where = { scanId: { in: scanIds } };
    const [severities, statuses, modules] = await Promise.all([
      this.prisma.finding.groupBy({ by: ['severity'], where }),
      this.prisma.finding.groupBy({ by: ['status'], where }),
      this.prisma.finding.groupBy({ by: ['module'], where }),
    ]);

    return {
      severities: sortKnownValues(
        severities.map((row) => row.severity),
        FINDING_SEVERITY_ORDER,
      ),
      statuses: sortKnownValues(
        statuses.map((row) => row.status),
        FINDING_STATUS_ORDER,
      ),
      modules: sortKnownValues(
        modules.map((row) => row.module),
        FINDING_MODULE_ORDER,
      ),
    };
  }

  async findOne(id: string): Promise<FindingResponse> {
    const finding = await this.prisma.finding.findUnique({
      where: { id },
      include: {
        scan: true,
        evidence: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (finding === null || finding.scan.deletedAt !== null) {
      throw new NotFoundException(`Finding ${id} was not found.`);
    }
    const [response] = await this.toResponses([finding]);
    return response;
  }

  async update(id: string, dto: UpdateFindingDto): Promise<FindingResponse> {
    const current = await this.prisma.finding.findUnique({
      where: { id },
      include: { scan: true },
    });
    if (current === null || current.scan.deletedAt !== null) {
      throw new NotFoundException(`Finding ${id} was not found.`);
    }
    this.assertStatusTransition(current.status, dto.status);
    await this.prisma.finding.update({
      where: { id },
      data: { status: dto.status },
    });
    return this.findOne(id);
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
    const finding = await this.prisma.finding.findUnique({
      where: { id: findingId },
      include: { evidence: true, scan: true },
    });
    if (finding === null || finding.scan.deletedAt !== null) {
      throw new NotFoundException(`Finding ${findingId} was not found.`);
    }

    const supporting = await this.supportingEvidence(finding);
    const evidence = supporting.find((item) => item.id === evidenceId);
    if (evidence === undefined) {
      throw new NotFoundException(`Evidence ${evidenceId} was not found for finding ${findingId}.`);
    }

    const stored = resolveStoredEvidenceFile(evidence.relativePath);
    if (stored === null) {
      throw new NotFoundException(`Evidence file for ${evidenceId} is unavailable.`);
    }

    return {
      absolutePath: stored.absolutePath,
      fileName: stored.fileName,
      contentType: evidence.contentType || 'application/octet-stream',
      byteSize: stored.byteSize,
    };
  }

  async compare(query: CompareFindingsDto): Promise<{
    scanId: string;
    baselineScanId: string;
    introduced: FindingResponse[];
    persistent: FindingResponse[];
    resolved: FindingResponse[];
    reopened: FindingResponse[];
  }> {
    const scan = await this.prisma.scan.findUnique({ where: { id: query.scanId } });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${query.scanId} was not found.`);
    }
    const baselineScanId = query.baselineScanId ?? scan.parentScanId;
    if (baselineScanId === null || baselineScanId === undefined) {
      throw new BadRequestException('A baseline scan is required for comparison.');
    }
    const baseline = await this.prisma.scan.findUnique({ where: { id: baselineScanId } });
    if (baseline === null || baseline.deletedAt !== null) {
      throw new NotFoundException(`Scan ${baselineScanId} was not found.`);
    }
    if (baseline.targetApplicationId !== scan.targetApplicationId) {
      throw new BadRequestException('Findings can only be compared across scans of the same application.');
    }

    const currentFindings = await this.findAll({ scanId: scan.id });
    const baselineFindings = await this.findAll({ scanId: baselineScanId });
    const currentActionable = currentFindings.filter((finding) => finding.status !== 'resolved');
    const comparison = compareFingerprints(
      currentActionable.map((finding) => finding.fingerprint),
      baselineFindings.map((finding) => ({
        fingerprint: finding.fingerprint,
        status: finding.status,
      })),
    );
    const resolvedCopies = currentFindings.filter((finding) => finding.comparison === 'resolved');

    return {
      scanId: scan.id,
      baselineScanId,
      introduced: currentActionable.filter((finding) => comparison.introduced.includes(finding.fingerprint)),
      persistent: currentActionable.filter((finding) => comparison.persistent.includes(finding.fingerprint)),
      reopened: currentActionable.filter((finding) => comparison.reopened.includes(finding.fingerprint)),
      resolved:
        resolvedCopies.length > 0
          ? resolvedCopies
          : baselineFindings.filter((finding) => comparison.resolved.includes(finding.fingerprint)),
    };
  }

  private async createFindingsFromResults(scanId: string): Promise<void> {
    const results = await this.prisma.testResult.findMany({ where: { scanId } });
    const existing = await this.prisma.finding.findMany({ where: { scanId } });
    const existingFingerprints = new Set(existing.map((finding) => finding.fingerprint));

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
      const evidence = await this.matchEvidence(scanId, result.checkId, result.target);
      if (evidence.length === 0) {
        continue;
      }
      // A browser failure is reported only with a record of what was actually seen.
      if (
        result.outcome !== 'untested' &&
        moduleForCheck(result.checkId) === 'browser' &&
        !evidence.some((item) => this.hasObservation(item))
      ) {
        continue;
      }

      const classification = classifyOutcome(result.outcome);
      try {
        const finding = await this.prisma.finding.create({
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
        existingFingerprints.add(fingerprint);
        await this.attachEvidence(finding.id, evidence.map((item) => item.id));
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

    for (const finding of findings) {
      if (finding.fingerprint.startsWith('ai.explore:')) {
        continue;
      }
      const [checkId, ...targetParts] = finding.fingerprint.split(':');
      const target = targetParts.join(':');
      const result = resultByFingerprint.get(finding.fingerprint);
      const classification = classifyOutcome(result?.outcome ?? 'fail', finding.classification);
      const matched = await this.matchEvidence(scanId, checkId, target);
      await this.attachEvidence(
        finding.id,
        matched.map((item) => item.id),
      );
      const attached = await this.prisma.evidence.findMany({ where: { findingId: finding.id } });
      // The recorded observation explains a finding best, so it comes first.
      const evidence = [
        ...attached.filter((item) => this.hasObservation(item)),
        ...attached.filter((item) => !this.hasObservation(item)),
      ];
      const facts = evidence.map((item) => this.toFact(item));
      const rootCause = buildRootCause({
        checkId,
        target,
        classification,
        title: finding.title,
        evidence: facts,
      });
      const existingSteps = this.readCorrelationSteps(evidence);
      await this.prisma.finding.update({
        where: { id: finding.id },
        data: {
          classification,
          severity: classifySeverity(checkId, classification, facts.map((item) => item.summary).join(' ')),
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
      current.filter((finding) => finding.status !== 'resolved').map((finding) => finding.fingerprint),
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

  private async matchEvidence(
    scanId: string,
    checkId: string,
    target: string,
    context?: FindingReadContext,
  ): Promise<Array<{ id: string; type: string; relativePath: string }>> {
    const stored = context?.evidenceByScan.get(scanId) ?? (await this.prisma.evidence.findMany({ where: { scanId } }));
    // File names are shortened, so an observation is also checked against the finding it was recorded for.
    const evidence = stored.filter((item) => {
      const payload = item.type === 'correlation' ? this.readJson(item.relativePath, context) : null;
      return (
        payload === null ||
        typeof payload.checkId !== 'string' ||
        typeof payload.target !== 'string' ||
        (payload.checkId === checkId && payload.target === redactSecrets(target))
      );
    });
    const matchedIds = new Set(
      evidence.filter((item) => evidenceMatchesFinding(item.relativePath, checkId, target)).map((item) => item.id),
    );
    const relatedPaths = new Set<string>();
    for (const item of evidence) {
      if (!matchedIds.has(item.id) || item.type !== 'correlation') {
        continue;
      }
      for (const path of relatedEvidencePaths(this.readJson(item.relativePath, context))) {
        relatedPaths.add(path);
      }
    }

    const routeUrl = target.match(/https?:\/\/[^\s#]+/)?.[0] ?? null;
    for (const item of evidence) {
      if (matchedIds.has(item.id) || relatedPaths.has(item.relativePath)) {
        continue;
      }
      const payload = item.type === 'screenshot' ? null : this.readJson(item.relativePath, context);
      if (payload === null || routeUrl === null || item.type === 'correlation') {
        continue;
      }
      const payloadRoute =
        (typeof payload.routeUrl === 'string' && payload.routeUrl) ||
        (typeof payload.pageUrl === 'string' && payload.pageUrl) ||
        (typeof payload.target === 'string' && payload.target) ||
        null;
      if (checkId === 'network.request_failed' && item.type === 'network' && payload.failed === true && payloadRoute === routeUrl) {
        matchedIds.add(item.id);
      }
      if (checkId.startsWith('flow.') && relatedPaths.size === 0 && payloadRoute === routeUrl) {
        matchedIds.add(item.id);
      }
    }

    return evidence.filter((item) => matchedIds.has(item.id) || relatedPaths.has(item.relativePath));
  }

  private async supportingEvidence(finding: {
    scanId: string;
    fingerprint: string;
    evidence: Array<{
      id: string;
      type: string;
      relativePath: string;
      sha256: string;
      byteSize: number;
      contentType: string;
      redacted: boolean;
      createdAt: Date;
    }>;
  }, context?: FindingReadContext): Promise<
    Array<{
      id: string;
      type: string;
      relativePath: string;
      sha256: string;
      byteSize: number;
      contentType: string;
      redacted: boolean;
      createdAt: Date;
    }>
  > {
    const { checkId, target } = splitFingerprint(finding.fingerprint);
    const matched = await this.matchEvidence(finding.scanId, checkId, target, context);
    if (matched.length === 0) {
      return finding.evidence;
    }
    if (context !== undefined) {
      const matchedIds = new Set(matched.map((item) => item.id));
      return (context.evidenceByScan.get(finding.scanId) ?? []).filter((item) => matchedIds.has(item.id));
    }
    return this.prisma.evidence.findMany({
      where: { id: { in: matched.map((item) => item.id) } },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async discoveredUrlFor(
    scanId: string,
    target: string,
    context?: FindingReadContext,
  ): Promise<string | null> {
    if (target.startsWith('http://') || target.startsWith('https://') || target.includes('http://') || target.includes('https://')) {
      return null;
    }
    if (context !== undefined) {
      return context.discoveredUrlByKey.get(`${scanId}:${target}`) ?? null;
    }
    const element = await this.prisma.discoveredElement.findFirst({
      where: { scanId, id: target },
      include: { route: true },
    });
    return element?.route?.url ?? null;
  }

  private async attachEvidence(findingId: string, evidenceIds: string[]): Promise<void> {
    for (const id of evidenceIds) {
      const current = await this.prisma.evidence.findUnique({ where: { id } });
      if (current === null || (current.findingId !== null && current.findingId !== findingId)) {
        continue;
      }
      await this.prisma.evidence.update({
        where: { id },
        data: { findingId },
      });
    }
  }

  private toFact(
    item: {
      type: string;
      relativePath: string;
    },
    context?: FindingReadContext,
  ): EvidenceFact {
    const payload = this.readJson(item.relativePath, context);
    if (item.type === 'screenshot') {
      return {
        type: item.type,
        relativePath: item.relativePath,
        summary: `Screenshot stored at ${item.relativePath}.`,
      };
    }
    if (item.type === 'correlation' && typeof payload?.observation === 'string') {
      return { type: item.type, relativePath: item.relativePath, summary: payload.observation };
    }
    if (payload !== null) {
      const status = typeof payload.status === 'number' ? ` HTTP ${payload.status}` : '';
      const url = typeof payload.url === 'string' ? ` ${payload.url}` : '';
      const routeUrl = typeof payload.routeUrl === 'string' ? ` ${payload.routeUrl}` : '';
      const errors = Array.isArray(payload.errors) ? ` console errors: ${payload.errors.join('; ')}` : '';
      const impact = typeof payload.impact === 'string' ? ` impact ${payload.impact}` : '';
      const selector = typeof payload.selector === 'string' ? ` selector ${payload.selector}` : '';
      const help = typeof payload.help === 'string' ? ` ${payload.help}` : '';
      const measurement =
        typeof payload.measurementType === 'string' ? ` ${payload.measurementType} measurement` : '';
      const severity = typeof payload.severity === 'string' ? ` severity ${payload.severity}` : '';
      const thresholds = Array.isArray(payload.thresholds) ? ` ${JSON.stringify(payload.thresholds)}` : '';
      return {
        type: item.type,
        relativePath: item.relativePath,
        summary:
          `Recorded ${item.type}${url}${routeUrl}${status}${errors}${impact}${selector}${help}${measurement}${severity}${thresholds}.`.trim(),
      };
    }
    return {
      type: item.type,
      relativePath: item.relativePath,
      summary: `Stored ${item.type} evidence at ${item.relativePath}.`,
    };
  }

  private hasObservation(item: { type: string; relativePath: string }): boolean {
    return item.type === 'correlation' && typeof this.readJson(item.relativePath)?.observation === 'string';
  }

  private readCorrelationSteps(
    evidence: Array<{ type: string; relativePath: string }>,
  ): string[] | undefined {
    for (const item of evidence) {
      if (item.type !== 'correlation') {
        continue;
      }
      const payload = this.readJson(item.relativePath);
      if (payload !== null && Array.isArray(payload.steps)) {
        return payload.steps.filter((step): step is string => typeof step === 'string');
      }
    }
    return undefined;
  }

  private readJson(relativePath: string, context?: FindingReadContext): Record<string, unknown> | null {
    if (context?.jsonByPath.has(relativePath)) {
      return context.jsonByPath.get(relativePath) ?? null;
    }
    const stored = resolveStoredEvidenceFile(relativePath);
    if (stored === null) {
      context?.jsonByPath.set(relativePath, null);
      return null;
    }
    try {
      const parsed = JSON.parse(readFileSync(stored.absolutePath, 'utf8')) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const payload = parsed as Record<string, unknown>;
        context?.jsonByPath.set(relativePath, payload);
        return payload;
      }
      context?.jsonByPath.set(relativePath, null);
      return null;
    } catch {
      context?.jsonByPath.set(relativePath, null);
      return null;
    }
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

  private sortOrder(query: ListFindingsDto): Prisma.FindingOrderByWithRelationInput {
    const sortOrder = query.sortOrder ?? 'desc';
    switch (query.sortBy) {
      case 'severity':
        return { severity: sortOrder };
      case 'title':
        return { title: sortOrder };
      case 'status':
        return { status: sortOrder };
      case 'classification':
        return { classification: sortOrder };
      default:
        return { createdAt: sortOrder };
    }
  }

  private assertStatusTransition(current: FindingStatus, next: FindingStatus): void {
    if (current === next) {
      return;
    }
    if (current === 'open' && next === 'resolved') {
      return;
    }
    if (current === 'reopened' && next === 'resolved') {
      return;
    }
    if (current === 'resolved' && next === 'reopened') {
      return;
    }
    throw new BadRequestException(`Finding status cannot change from ${current} to ${next}.`);
  }

  private async toResponses(
    findings: Array<Parameters<FindingsService['toResponse']>[0]>,
  ): Promise<FindingResponse[]> {
    const context = await this.loadReadContext(findings.map((finding) => finding.scanId));
    return Promise.all(findings.map((finding) => this.toResponse(finding, context)));
  }

  private async toSummaryResponses(
    findings: Array<{
      id: string;
      scanId: string;
      fingerprint: string;
      classification: string;
      module: string;
      severity: string;
      title: string;
      status: string;
      comparison: string | null;
      createdAt: Date;
      updatedAt: Date;
      scan: { targetApplicationId: string };
    }>,
  ): Promise<FindingSummaryResponse[]> {
    const discoveredUrlByKey = await this.loadDiscoveredUrlsForFindings(findings);
    return findings.map((finding) => {
      const { target } = splitFingerprint(finding.fingerprint);
      const discoveredUrl = discoveredUrlByKey.get(`${finding.scanId}:${target}`) ?? null;
      return {
        id: finding.id,
        scanId: finding.scanId,
        applicationId: finding.scan.targetApplicationId,
        fingerprint: finding.fingerprint,
        classification: finding.classification,
        module: finding.module,
        source: finding.module === 'ai' ? 'ai' : 'standard',
        severity: finding.severity,
        title: finding.title,
        status: finding.status,
        comparison: finding.comparison,
        affectedUrl: findingAffectedUrl(finding.fingerprint, discoveredUrl),
        createdAt: finding.createdAt,
        updatedAt: finding.updatedAt,
      };
    });
  }

  private async loadDiscoveredUrlsForFindings(
    findings: Array<{ scanId: string; fingerprint: string }>,
  ): Promise<Map<string, string | null>> {
    const discoveredUrlByKey = new Map<string, string | null>();
    const elementIds = new Set<string>();
    const scanIds = new Set<string>();
    for (const finding of findings) {
      const { target } = splitFingerprint(finding.fingerprint);
      if (target.length === 0 || /https?:\/\//.test(target)) {
        continue;
      }
      elementIds.add(target);
      scanIds.add(finding.scanId);
    }
    if (elementIds.size === 0) {
      return discoveredUrlByKey;
    }
    const elements = await this.prisma.discoveredElement.findMany({
      where: {
        id: { in: [...elementIds] },
        scanId: { in: [...scanIds] },
      },
      select: {
        id: true,
        scanId: true,
        routeId: true,
      },
    });
    const routeIds = [...new Set(elements.map((element) => element.routeId).filter((id): id is string => Boolean(id)))];
    const routes =
      routeIds.length === 0
        ? []
        : await this.prisma.discoveredRoute.findMany({
            where: { id: { in: routeIds } },
            select: { id: true, url: true },
          });
    const urlByRouteId = new Map(routes.map((route) => [route.id, route.url]));
    for (const element of elements) {
      discoveredUrlByKey.set(
        `${element.scanId}:${element.id}`,
        element.routeId ? (urlByRouteId.get(element.routeId) ?? null) : null,
      );
    }
    return discoveredUrlByKey;
  }

  private async loadReadContext(scanIds: string[]): Promise<FindingReadContext> {
    const uniqueScanIds = [...new Set(scanIds)];
    const context: FindingReadContext = {
      evidenceByScan: new Map(),
      discoveredUrlByKey: new Map(),
      jsonByPath: new Map(),
      availableByPath: new Map(),
    };
    if (uniqueScanIds.length === 0) {
      return context;
    }

    const [evidence, elements] = await Promise.all([
      this.prisma.evidence.findMany({
        where: { scanId: { in: uniqueScanIds } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.discoveredElement.findMany({
        where: { scanId: { in: uniqueScanIds } },
        include: { route: true },
      }),
    ]);

    for (const item of evidence) {
      const current = context.evidenceByScan.get(item.scanId) ?? [];
      current.push(item);
      context.evidenceByScan.set(item.scanId, current);
      context.availableByPath.set(
        item.relativePath,
        resolveStoredEvidenceFile(item.relativePath) !== null,
      );
      if (item.type !== 'screenshot') {
        this.readJson(item.relativePath, context);
      }
    }
    for (const element of elements) {
      context.discoveredUrlByKey.set(`${element.scanId}:${element.id}`, element.route?.url ?? null);
    }
    return context;
  }

  private isEvidenceAvailable(relativePath: string, context?: FindingReadContext): boolean {
    if (context?.availableByPath.has(relativePath)) {
      return context.availableByPath.get(relativePath) ?? false;
    }
    const available = resolveStoredEvidenceFile(relativePath) !== null;
    context?.availableByPath.set(relativePath, available);
    return available;
  }

  private async toResponse(finding: {
    id: string;
    scanId: string;
    fingerprint: string;
    classification: string;
    module: string;
    severity: string;
    title: string;
    status: string;
    comparison: string | null;
    rootCause: string | null;
    evidenceNotes: string | null;
    assumptions: string | null;
    reproductionSteps: string | null;
    createdAt: Date;
    updatedAt: Date;
    scan: { targetApplicationId: string };
    evidence: Array<{
      id: string;
      type: string;
      relativePath: string;
      sha256: string;
      byteSize: number;
      contentType: string;
      redacted: boolean;
      createdAt: Date;
    }>;
  }, context?: FindingReadContext): Promise<FindingResponse> {
    const evidence = await this.supportingEvidence(finding, context);
    const { target } = splitFingerprint(finding.fingerprint);
    const discoveredUrl = await this.discoveredUrlFor(finding.scanId, target, context);
    const storedSteps = this.parseStringArray(finding.reproductionSteps);
    const evidencePayloads = evidence.map((item) => ({
      type: item.type,
      relativePath: item.relativePath,
      payload:
        item.contentType === 'application/json' || item.type !== 'screenshot'
          ? this.readJson(item.relativePath, context)
          : null,
    }));
    const evidenceNotes = evidence.map((item) => this.toFact(item, context).summary);
    const handoff = buildFindingHandoff({
      fingerprint: finding.fingerprint,
      title: finding.title,
      classification: finding.classification,
      rootCause: finding.rootCause,
      evidenceNotes,
      assumptions: this.parseStringArray(finding.assumptions),
      reproductionSteps: storedSteps,
      evidence: evidencePayloads,
      discoveredUrl,
    });

    return {
      id: finding.id,
      scanId: finding.scanId,
      applicationId: finding.scan.targetApplicationId,
      fingerprint: finding.fingerprint,
      classification: finding.classification,
      module: finding.module,
      source: finding.module === 'ai' ? 'ai' : 'standard',
      severity: finding.severity,
      title: finding.title,
      status: finding.status,
      comparison: finding.comparison,
      description: handoff.description,
      affectedUrl: handoff.affectedUrl,
      expectedBehavior: handoff.expectedBehavior,
      actualBehavior: handoff.actualBehavior,
      probableRootCause: handoff.probableRootCause,
      suggestedFix: handoff.suggestedFix,
      rootCause: finding.rootCause,
      evidenceNotes,
      assumptions: this.parseStringArray(finding.assumptions),
      reproductionSteps: handoff.reproductionSteps,
      createdAt: finding.createdAt,
      updatedAt: finding.updatedAt,
      evidence: evidence.map((item) => ({
        id: item.id,
        type: item.type,
        relativePath: item.relativePath,
        sha256: item.sha256,
        byteSize: item.byteSize,
        contentType: item.contentType,
        redacted: item.redacted,
        createdAt: item.createdAt,
        available: this.isEvidenceAvailable(item.relativePath, context),
        fileUrl: `/findings/${finding.id}/evidence/${item.id}/file`,
      })),
    };
  }

  private async loadFindingRows(
    query: ListFindingsDto,
    pagination?: { skip: number; take: number; where: Prisma.FindingWhereInput },
  ) {
    const where = pagination?.where ?? (await this.buildFindingListWhere(query));
    return this.prisma.finding.findMany({
      where,
      include: {
        scan: true,
        evidence: { orderBy: { createdAt: 'asc' as const } },
      },
      orderBy: this.sortOrder(query),
      ...(pagination ? { skip: pagination.skip, take: pagination.take } : {}),
    });
  }

  private async loadFindingSummaryRows(
    query: ListFindingsDto,
    pagination?: { skip: number; take: number; where: Prisma.FindingWhereInput },
  ) {
    const where = pagination?.where ?? (await this.buildFindingListWhere(query));
    return this.prisma.finding.findMany({
      where,
      select: {
        id: true,
        scanId: true,
        fingerprint: true,
        classification: true,
        module: true,
        severity: true,
        title: true,
        status: true,
        comparison: true,
        createdAt: true,
        updatedAt: true,
        scan: { select: { targetApplicationId: true } },
      },
      orderBy: this.sortOrder(query),
      ...(pagination ? { skip: pagination.skip, take: pagination.take } : {}),
    });
  }

  private async toFindingListResponses(
    _query: ListFindingsDto,
    findings: Array<Parameters<FindingsService['toResponse']>[0]>,
  ): Promise<FindingResponse[]> {
    return this.toResponses(findings);
  }

  private async buildFindingListWhere(query: ListFindingsDto): Promise<Prisma.FindingWhereInput> {
    const scanIds = await this.resolveFindingScanIds(query.scanId);
    const needles = findingSearchNeedles(query.q ?? '');
    const matchingElementIds =
      needles.length === 0 ? [] : await this.findElementIdsMatchingSearch(scanIds, needles);
    const searchWhere = findingSearchWhere(needles, matchingElementIds);

    return {
      scanId: scanIds === null ? query.scanId : { in: scanIds },
      classification: query.classification,
      severity: query.severity as FindingSeverity | undefined,
      status: query.status as FindingStatus | undefined,
      module: query.module as FindingModule | undefined,
      comparison: query.comparison as FindingComparison | undefined,
      scan: {
        ...(scanIds === null && !query.scanId ? { deletedAt: null } : {}),
        ...(query.applicationId ? { targetApplicationId: query.applicationId } : {}),
      },
      ...(searchWhere ?? {}),
    };
  }

  private async findElementIdsMatchingSearch(
    scanIds: string[] | null,
    needles: string[],
  ): Promise<string[]> {
    const elements = await this.prisma.discoveredElement.findMany({
      where: {
        ...(scanIds === null ? {} : { scanId: { in: scanIds } }),
        route: {
          OR: needles.map((needle) => ({ url: { contains: needle } })),
        },
      },
      select: { id: true },
    });
    return elements.map((element) => element.id);
  }

  private async resolveFindingScanIds(scanId: string | undefined): Promise<string[] | null> {
    if (scanId === undefined) {
      return null;
    }
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      select: { id: true, standardScanId: true },
    });
    if (scan?.standardScanId) {
      return [scan.id, scan.standardScanId];
    }
    return [scanId];
  }

  private parseStringArray(value: string | null): string[] {
    if (value === null) {
      return [];
    }
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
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
