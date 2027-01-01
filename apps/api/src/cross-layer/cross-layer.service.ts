import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { getEvidenceDir } from '../database/storage-paths.js';
import { Prisma, type TestOutcome } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import {
  correlate,
  type ApiExchangeObservation,
  type EvidenceRef,
  type InteractionObservation,
  type NetworkObservation,
} from './correlation.js';
import { CrossLayerCancelledError, CrossLayerTimeoutError } from './cross-layer.errors.js';

@Injectable()
export class CrossLayerService {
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

    const evidenceRows = await this.prisma.evidence.findMany({
      where: { scanId },
      orderBy: { createdAt: 'asc' },
    });
    const apiResults = await this.prisma.testResult.findMany({
      where: { scanId, checkId: { startsWith: 'api.' } },
    });

    const evidence: EvidenceRef[] = [];
    const interactions: InteractionObservation[] = [];
    const network: NetworkObservation[] = [];
    const apiExchanges: ApiExchangeObservation[] = [];
    const consoleByRoute = new Map<string, string[]>();

    for (const item of evidenceRows) {
      const payload = this.readJson(item.relativePath);
      evidence.push({
        relativePath: item.relativePath,
        type: item.type,
        url: typeof payload?.url === 'string' ? payload.url : null,
        routeUrl:
          typeof payload?.routeUrl === 'string'
            ? payload.routeUrl
            : typeof payload?.pageUrl === 'string'
              ? payload.pageUrl
              : null,
      });

      if (item.type === 'snapshot' && payload !== null && (payload.kind === 'page' || payload.kind === 'interaction')) {
        interactions.push(payload as unknown as InteractionObservation);
      }
      if (item.type === 'network' && payload !== null) {
        network.push(payload as unknown as NetworkObservation);
      }
      if (item.type === 'api_exchange' && payload !== null) {
        apiExchanges.push(payload as unknown as ApiExchangeObservation);
      }
      if (item.type === 'console' && payload !== null) {
        const routeUrl = typeof payload.routeUrl === 'string' ? payload.routeUrl : '';
        const errors = Array.isArray(payload.errors)
          ? payload.errors.filter((entry): entry is string => typeof entry === 'string')
          : [];
        consoleByRoute.set(routeUrl, [...(consoleByRoute.get(routeUrl) ?? []), ...errors]);
      }
    }

    for (const interaction of interactions) {
      if (interaction.kind === 'page' && interaction.consoleErrors.length === 0) {
        interaction.consoleErrors = consoleByRoute.get(interaction.routeUrl) ?? [];
      }
    }

    this.assertActive(startedAt, executionTimeoutMs);
    const result = correlate({
      interactions,
      network,
      apiExchanges,
      apiResults: apiResults.map((item) => ({
        checkId: item.checkId,
        target: item.target,
        outcome: item.outcome,
      })),
      evidence,
    });

    const total = Math.max(result.checks.length, 1);
    let completed = 0;
    for (const check of result.checks) {
      this.assertActive(startedAt, executionTimeoutMs);
      await this.recordResult(scanId, check.checkId, check.target, check.outcome);
      completed += 1;
      if (onProgress) {
        await onProgress(completed, total);
      }
    }

    const findings = [...result.findings].sort(
      (left, right) => severityRank(right.severity) - severityRank(left.severity),
    );
    for (const finding of findings) {
      this.assertActive(startedAt, executionTimeoutMs);
      await this.persistFinding(scanId, finding);
    }
  }

  private async persistFinding(
    scanId: string,
    finding: ReturnType<typeof correlate>['findings'][number],
  ): Promise<void> {
    // Findings on one page can share their first 80 characters, so a hash keeps their evidence apart.
    const hash = createHash('sha256').update(finding.fingerprint).digest('hex').slice(0, 8);
    const stored = storeEvidenceFile(
      scanId,
      `correlation-${finding.fingerprint.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}-${hash}.json`,
      Buffer.from(
        JSON.stringify({
          ...finding.payload,
          steps: finding.steps,
          relatedEvidencePaths: finding.relatedEvidencePaths,
        }),
        'utf8',
      ),
      'application/json',
    );

    let correlationEvidenceId: string | null = null;
    try {
      const created = await this.prisma.evidence.create({
        data: {
          scanId,
          type: 'correlation',
          relativePath: stored.relativePath,
          sha256: stored.sha256,
          byteSize: stored.byteSize,
          contentType: stored.contentType,
          redacted: true,
        },
      });
      correlationEvidenceId = created.id;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }

    let findingId: string;
    try {
      const created = await this.prisma.finding.create({
        data: {
          scanId,
          fingerprint: finding.fingerprint,
          classification: finding.classification,
          module: 'cross_layer',
          severity: finding.severity,
          title: finding.title,
          status: 'open',
        },
      });
      findingId = created.id;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
      const existing = await this.prisma.finding.findUnique({
        where: { scanId_fingerprint: { scanId, fingerprint: finding.fingerprint } },
      });
      if (existing === null) {
        throw error;
      }
      findingId = existing.id;
    }

    const paths = new Set(finding.relatedEvidencePaths);
    paths.add(stored.relativePath);
    const evidenceRows = await this.prisma.evidence.findMany({
      where: { scanId, relativePath: { in: [...paths] } },
    });
    for (const row of evidenceRows) {
      if (row.findingId !== null && row.findingId !== findingId) {
        continue;
      }
      await this.prisma.evidence.update({
        where: { id: row.id },
        data: { findingId },
      });
    }
    if (correlationEvidenceId !== null) {
      await this.prisma.evidence.update({
        where: { id: correlationEvidenceId },
        data: { findingId },
      });
    }
  }

  private async recordResult(
    scanId: string,
    checkId: string,
    target: string,
    outcome: TestOutcome,
  ): Promise<void> {
    try {
      await this.prisma.testResult.create({
        data: { scanId, checkId, target, outcome },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  private readJson(relativePath: string): Record<string, unknown> | null {
    try {
      const raw = readFileSync(resolve(getEvidenceDir(), relativePath), 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.cancelled || this.scanControl.isCancelled()) {
      throw new CrossLayerCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new CrossLayerTimeoutError();
    }
  }
}

function severityRank(severity: 'critical' | 'high' | 'medium' | 'low'): number {
  switch (severity) {
    case 'critical':
      return 4;
    case 'high':
      return 3;
    case 'medium':
      return 2;
    default:
      return 1;
  }
}
