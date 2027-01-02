import { Injectable } from '@nestjs/common';
import { buildFindingHandoff, findingAffectedUrl, splitFingerprint } from './handoff.js';
import { buildFindingFixHint } from './finding-fix-hints.js';
import { FindingsEvidenceStore } from './findings-evidence-store.js';
import type {
  EvidenceRow,
  FindingReadContext,
  FindingResponse,
  FindingSummaryResponse,
} from './findings-response.types.js';

export type {
  FindingFilterOptions,
  FindingReadContext,
  FindingResponse,
  FindingSummaryResponse,
} from './findings-response.types.js';

@Injectable()
export class FindingsResponseService {
  constructor(private readonly evidenceStore: FindingsEvidenceStore) {}

  async toResponses(
    findings: Array<Parameters<FindingsResponseService['toResponse']>[0]>,
  ): Promise<FindingResponse[]> {
    const context = await this.evidenceStore.loadReadContext(
      findings.map((finding) => finding.scanId),
    );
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
    const discoveredUrlByKey = await this.evidenceStore.loadDiscoveredUrlsForFindings(findings);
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

  supportingEvidence(
    finding: {
      scanId: string;
      fingerprint: string;
      evidence: EvidenceRow[];
    },
    context?: FindingReadContext,
  ) {
    return this.evidenceStore.supportingEvidence(finding, context);
  }

  matchEvidence(scanId: string, checkId: string, target: string, context?: FindingReadContext) {
    return this.evidenceStore.matchEvidence(scanId, checkId, target, context);
  }

  toFact(
    item: {
      type: string;
      relativePath: string;
    },
    context?: FindingReadContext,
  ) {
    return this.evidenceStore.toFact(item, context);
  }

  hasObservation(item: { type: string; relativePath: string }): boolean {
    return this.evidenceStore.hasObservation(item);
  }

  readCorrelationSteps(
    evidence: Array<{ type: string; relativePath: string }>,
  ): string[] | undefined {
    return this.evidenceStore.readCorrelationSteps(evidence);
  }

  loadScanEvidenceContext(scanId: string): Promise<FindingReadContext> {
    return this.evidenceStore.loadScanEvidenceContext(scanId);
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
    const evidence = await this.evidenceStore.supportingEvidence(finding, context);
    const { target } = splitFingerprint(finding.fingerprint);
    const discoveredUrl = await this.evidenceStore.discoveredUrlFor(
      finding.scanId,
      target,
      context,
    );
    const storedSteps = this.parseStringArray(finding.reproductionSteps);
    const evidencePayloads = evidence.map((item) => ({
      type: item.type,
      relativePath: item.relativePath,
      payload:
        item.contentType === 'application/json' || item.type !== 'screenshot'
          ? this.evidenceStore.readJson(item.relativePath, context)
          : null,
    }));
    const evidenceNotes = evidence.map((item) => this.evidenceStore.toFact(item, context).summary);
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
      fixHint: buildFindingFixHint({
        fingerprint: finding.fingerprint,
        classification: finding.classification,
        module: finding.module,
        title: finding.title,
        description: handoff.description,
        actualBehavior: handoff.actualBehavior,
        probableRootCause: handoff.probableRootCause,
        suggestedFix: handoff.suggestedFix,
        affectedUrl: handoff.affectedUrl,
        evidenceNotes,
        assumptions: this.parseStringArray(finding.assumptions),
      }),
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
        available: this.evidenceStore.isEvidenceAvailable(item.relativePath, context),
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
