import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { redactSecrets } from '../security/redact.js';
import type { EvidenceFact } from './intelligence.js';
import { evidenceMatchesFinding, relatedEvidencePaths } from './evidence-match.js';
import { buildFindingHandoff, findingAffectedUrl, splitFingerprint } from './handoff.js';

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

export type FindingReadContext = {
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

type EvidenceRow = {
  id: string;
  type: string;
  relativePath: string;
  sha256: string;
  byteSize: number;
  contentType: string;
  redacted: boolean;
  createdAt: Date;
};

@Injectable()
export class FindingsResponseService {
  constructor(private readonly prisma: PrismaService) {}

  async toResponses(
    findings: Array<Parameters<FindingsResponseService['toResponse']>[0]>,
  ): Promise<FindingResponse[]> {
    const context = await this.loadReadContext(findings.map((finding) => finding.scanId));
    return Promise.all(findings.map((finding) => this.toResponse(finding, context)));
  }

  async toSummaryResponses(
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

  async supportingEvidence(
    finding: {
      scanId: string;
      fingerprint: string;
      evidence: EvidenceRow[];
    },
    context?: FindingReadContext,
  ): Promise<EvidenceRow[]> {
    const { checkId, target } = splitFingerprint(finding.fingerprint);
    const matched = await this.matchEvidence(finding.scanId, checkId, target, context);
    if (matched.length === 0) {
      return finding.evidence;
    }
    if (context !== undefined) {
      const matchedIds = new Set(matched.map((item) => item.id));
      return (context.evidenceByScan.get(finding.scanId) ?? []).filter((item) =>
        matchedIds.has(item.id),
      );
    }
    return this.prisma.evidence.findMany({
      where: { id: { in: matched.map((item) => item.id) } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async matchEvidence(
    scanId: string,
    checkId: string,
    target: string,
    context?: FindingReadContext,
  ): Promise<Array<{ id: string; type: string; relativePath: string }>> {
    const stored =
      context?.evidenceByScan.get(scanId) ??
      (await this.prisma.evidence.findMany({ where: { scanId } }));
    // File names are shortened, so an observation is also checked against the finding it was recorded for.
    const evidence = stored.filter((item) => {
      const payload =
        item.type === 'correlation' ? this.readJson(item.relativePath, context) : null;
      return (
        payload === null ||
        typeof payload.checkId !== 'string' ||
        typeof payload.target !== 'string' ||
        (payload.checkId === checkId && payload.target === redactSecrets(target))
      );
    });
    const matchedIds = new Set(
      evidence
        .filter((item) => evidenceMatchesFinding(item.relativePath, checkId, target))
        .map((item) => item.id),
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
      if (
        checkId === 'network.request_failed' &&
        item.type === 'network' &&
        payload.failed === true &&
        payloadRoute === routeUrl
      ) {
        matchedIds.add(item.id);
      }
      if (checkId.startsWith('flow.') && relatedPaths.size === 0 && payloadRoute === routeUrl) {
        matchedIds.add(item.id);
      }
    }

    return evidence.filter(
      (item) => matchedIds.has(item.id) || relatedPaths.has(item.relativePath),
    );
  }

  private async discoveredUrlFor(
    scanId: string,
    target: string,
    context?: FindingReadContext,
  ): Promise<string | null> {
    if (
      target.startsWith('http://') ||
      target.startsWith('https://') ||
      target.includes('http://') ||
      target.includes('https://')
    ) {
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

  toFact(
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
      const errors = Array.isArray(payload.errors)
        ? ` console errors: ${payload.errors.join('; ')}`
        : '';
      const impact = typeof payload.impact === 'string' ? ` impact ${payload.impact}` : '';
      const selector = typeof payload.selector === 'string' ? ` selector ${payload.selector}` : '';
      const help = typeof payload.help === 'string' ? ` ${payload.help}` : '';
      const measurement =
        typeof payload.measurementType === 'string'
          ? ` ${payload.measurementType} measurement`
          : '';
      const severity = typeof payload.severity === 'string' ? ` severity ${payload.severity}` : '';
      const thresholds = Array.isArray(payload.thresholds)
        ? ` ${JSON.stringify(payload.thresholds)}`
        : '';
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

  hasObservation(item: { type: string; relativePath: string }): boolean {
    return (
      item.type === 'correlation' &&
      typeof this.readJson(item.relativePath)?.observation === 'string'
    );
  }

  readCorrelationSteps(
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

  private readJson(
    relativePath: string,
    context?: FindingReadContext,
  ): Record<string, unknown> | null {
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
    const routeIds = [...new Set(elements.map((element) => element.routeId))];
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
        urlByRouteId.get(element.routeId) ?? null,
      );
    }
    return discoveredUrlByKey;
  }

  async loadScanEvidenceContext(scanId: string): Promise<FindingReadContext> {
    return this.loadReadContext([scanId]);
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

  private async toResponse(
    finding: {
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
      evidence: EvidenceRow[];
    },
    context?: FindingReadContext,
  ): Promise<FindingResponse> {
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

  private parseStringArray(value: string | null): string[] {
    if (value === null) {
      return [];
    }
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];
    } catch {
      return [];
    }
  }
}
