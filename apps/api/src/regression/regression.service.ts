import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEvidenceDir } from '../database/storage-paths.js';
import { FindingsService, type FindingResponse } from '../findings/findings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { RegressionQueryDto } from './dto/regression-query.dto.js';
import {
  classifyIntroducedFinding,
  compareInventory,
  detectNewlyBrokenInteractions,
  elementKey,
  type BrokenInteraction,
  type CheckSnapshot,
  type ElementSnapshot,
  type InventoryChange,
  type RouteSnapshot,
} from './inventory.js';
import { RegressionCancelledError, RegressionTimeoutError } from './regression.errors.js';

type ClassifiedFinding = FindingResponse & {
  changeClass: 'regression' | 'expected_change' | 'unchanged';
};

export type RegressionSummary = {
  scanId: string;
  applicationId: string;
  baselineScanId: string | null;
  introduced: ClassifiedFinding[];
  persistent: ClassifiedFinding[];
  resolved: ClassifiedFinding[];
  reopened: ClassifiedFinding[];
  regressions: ClassifiedFinding[];
  expectedChanges: Array<ClassifiedFinding | InventoryChange>;
  routes: {
    added: string[];
    removed: string[];
    changed: Array<{
      url: string;
      previousStatus: number | null;
      currentStatus: number | null;
      previousTitle: string | null;
      currentTitle: string | null;
    }>;
  };
  elements: {
    added: string[];
    removed: string[];
  };
  newlyBroken: BrokenInteraction[];
  history: {
    baselineScanId: string | null;
    baselineFindingFingerprints: string[];
    currentFindingFingerprints: string[];
    baselineEvidenceCount: number;
    currentEvidenceCount: number;
    baselineEvidencePreserved: boolean;
    currentEvidencePreserved: boolean;
  };
};

@Injectable()
export class RegressionTestingService {
  private cancelled = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly findingsService: FindingsService,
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
    await this.scanControl.checkpoint(scanId);
    const startedAt = Date.now();
    this.assertActive(startedAt, executionTimeoutMs);

    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    this.assertActive(startedAt, executionTimeoutMs);
    if (onProgress) {
      await onProgress(1, 1);
    }
  }

  async getSummary(query: RegressionQueryDto): Promise<RegressionSummary> {
    return this.buildSummary(query.scanId, query.baselineScanId);
  }

  private async buildSummary(
    scanId: string,
    requestedBaselineScanId?: string,
  ): Promise<RegressionSummary> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }
    if (
      scan.status !== 'completed' &&
      scan.currentStage !== 'regression' &&
      scan.currentStage !== 'intelligence'
    ) {
      throw new BadRequestException(
        'Regression comparison requires a scan that has finished intelligence.',
      );
    }

    const baseline = await this.resolveBaseline(scan, requestedBaselineScanId);
    const currentFindings = await this.findingsService.findAll({ scanId });
    const currentEvidence = await this.loadEvidenceFacts(scanId);
    const currentFingerprints = currentFindings.map((finding) => finding.fingerprint).sort();

    if (baseline === null) {
      return {
        scanId,
        applicationId: scan.targetApplicationId,
        baselineScanId: null,
        introduced: currentFindings
          .filter((finding) => finding.status !== 'resolved')
          .map((finding) => ({ ...finding, changeClass: 'unchanged' as const })),
        persistent: [],
        resolved: [],
        reopened: [],
        regressions: [],
        expectedChanges: [],
        routes: { added: [], removed: [], changed: [] },
        elements: { added: [], removed: [] },
        newlyBroken: [],
        history: {
          baselineScanId: null,
          baselineFindingFingerprints: [],
          currentFindingFingerprints: currentFingerprints,
          baselineEvidenceCount: 0,
          currentEvidenceCount: currentEvidence.count,
          baselineEvidencePreserved: true,
          currentEvidencePreserved: currentEvidence.preserved,
        },
      };
    }

    const comparison = await this.findingsService.compare({
      scanId,
      baselineScanId: baseline.id,
    });
    const inventory = compareInventory(
      await this.loadRoutes(scanId),
      await this.loadRoutes(baseline.id),
      await this.loadElements(scanId),
      await this.loadElements(baseline.id),
    );
    const findingRoutes = await this.findingRouteMap(scanId);
    const baselineFindingRoutes = await this.findingRouteMap(baseline.id);
    const classifiedIntroduced = comparison.introduced.map((finding) =>
      this.classifyFinding(finding, inventory.addedRoutes, findingRoutes),
    );
    const classifiedPersistent = comparison.persistent.map((finding) => ({
      ...finding,
      changeClass: 'unchanged' as const,
    }));
    const classifiedResolved = comparison.resolved.map((finding) =>
      this.classifyResolved(finding, inventory.removedRoutes, baselineFindingRoutes),
    );
    const classifiedReopened = comparison.reopened.map((finding) => ({
      ...finding,
      changeClass: 'regression' as const,
    }));
    const newlyBroken = detectNewlyBrokenInteractions(
      await this.loadStableChecks(scanId),
      await this.loadStableChecks(baseline.id),
      inventory.addedRoutes,
    );
    const baselineEvidence = await this.loadEvidenceFacts(baseline.id);
    const baselineFindings = await this.findingsService.findAll({ scanId: baseline.id });

    const regressions = [
      ...classifiedIntroduced.filter((finding) => finding.changeClass === 'regression'),
      ...classifiedReopened,
    ];
    const expectedChanges: Array<ClassifiedFinding | InventoryChange> = [
      ...inventory.expectedChanges,
      ...classifiedIntroduced.filter((finding) => finding.changeClass === 'expected_change'),
      ...classifiedResolved.filter((finding) => finding.changeClass === 'expected_change'),
    ];

    return {
      scanId,
      applicationId: scan.targetApplicationId,
      baselineScanId: baseline.id,
      introduced: classifiedIntroduced,
      persistent: classifiedPersistent,
      resolved: classifiedResolved,
      reopened: classifiedReopened,
      regressions,
      expectedChanges,
      routes: {
        added: inventory.addedRoutes,
        removed: inventory.removedRoutes,
        changed: inventory.changedRoutes,
      },
      elements: {
        added: inventory.addedElements,
        removed: inventory.removedElements,
      },
      newlyBroken,
      history: {
        baselineScanId: baseline.id,
        baselineFindingFingerprints: baselineFindings.map((finding) => finding.fingerprint).sort(),
        currentFindingFingerprints: currentFingerprints,
        baselineEvidenceCount: baselineEvidence.count,
        currentEvidenceCount: currentEvidence.count,
        baselineEvidencePreserved: baselineEvidence.preserved,
        currentEvidencePreserved: currentEvidence.preserved,
      },
    };
  }

  private async resolveBaseline(
    scan: { id: string; targetApplicationId: string; parentScanId: string | null; createdAt: Date },
    requestedBaselineScanId?: string,
  ): Promise<{ id: string } | null> {
    const baselineScanId = requestedBaselineScanId ?? scan.parentScanId;
    if (baselineScanId) {
      const baseline = await this.prisma.scan.findUnique({ where: { id: baselineScanId } });
      if (baseline === null || baseline.deletedAt !== null) {
        throw new NotFoundException(`Scan ${baselineScanId} was not found.`);
      }
      if (baseline.targetApplicationId !== scan.targetApplicationId) {
        throw new BadRequestException(
          'Regression comparison requires scans of the same application.',
        );
      }
      if (baseline.id === scan.id) {
        throw new BadRequestException('A scan cannot be compared with itself.');
      }
      return { id: baseline.id };
    }

    const previous = await this.prisma.scan.findFirst({
      where: {
        targetApplicationId: scan.targetApplicationId,
        status: 'completed',
        deletedAt: null,
        id: { not: scan.id },
        createdAt: { lt: scan.createdAt },
      },
      orderBy: { createdAt: 'desc' },
    });
    return previous === null ? null : { id: previous.id };
  }

  private classifyFinding(
    finding: FindingResponse,
    addedRoutes: string[],
    findingRoutes: Map<string, string | null>,
  ): ClassifiedFinding {
    const routeUrl = findingRoutes.get(finding.fingerprint) ?? null;
    const changeClass =
      (routeUrl !== null && addedRoutes.includes(routeUrl)) ||
      classifyIntroducedFinding(finding.fingerprint, addedRoutes) === 'expected_change'
        ? 'expected_change'
        : 'regression';
    return { ...finding, changeClass };
  }

  private classifyResolved(
    finding: FindingResponse,
    removedRoutes: string[],
    findingRoutes: Map<string, string | null>,
  ): ClassifiedFinding {
    const routeUrl = findingRoutes.get(finding.fingerprint) ?? null;
    const changeClass =
      routeUrl !== null && removedRoutes.includes(routeUrl) ? 'expected_change' : 'unchanged';
    return { ...finding, changeClass };
  }

  private async findingRouteMap(scanId: string): Promise<Map<string, string | null>> {
    const findings = await this.prisma.finding.findMany({ where: { scanId } });
    const elements = await this.prisma.discoveredElement.findMany({
      where: { scanId },
      include: { route: true },
    });
    const elementById = new Map(elements.map((element) => [element.id, element]));
    const routes = new Map<string, string | null>();
    for (const finding of findings) {
      const [, ...targetParts] = finding.fingerprint.split(':');
      const target = targetParts.join(':');
      const element = elementById.get(target);
      if (element !== undefined) {
        routes.set(finding.fingerprint, element.route?.url ?? null);
        continue;
      }
      const match = target.match(/https?:\/\/[^\s#|]+/);
      routes.set(
        finding.fingerprint,
        match?.[0] ?? (target.startsWith('http') ? target.split('#')[0] : null),
      );
    }
    return routes;
  }

  private async loadRoutes(scanId: string): Promise<RouteSnapshot[]> {
    const routes = await this.prisma.discoveredRoute.findMany({ where: { scanId } });
    return routes.map((route) => ({
      url: route.url,
      httpStatus: route.httpStatus,
      title: route.title,
    }));
  }

  private async loadElements(scanId: string): Promise<ElementSnapshot[]> {
    const elements = await this.prisma.discoveredElement.findMany({
      where: { scanId },
      include: { route: true },
    });
    return elements.map((element) => ({
      routeUrl: element.route?.url ?? null,
      role: element.role,
      name: element.name,
      selectorHint: element.selectorHint,
    }));
  }

  private async loadStableChecks(scanId: string): Promise<CheckSnapshot[]> {
    const results = await this.prisma.testResult.findMany({ where: { scanId } });
    const elements = await this.prisma.discoveredElement.findMany({
      where: { scanId },
      include: { route: true },
    });
    const elementById = new Map(elements.map((element) => [element.id, element]));
    return results.map((result) => {
      const element = elementById.get(result.target);
      return {
        checkId: result.checkId,
        target:
          element === undefined
            ? result.target
            : elementKey({
                routeUrl: element.route?.url ?? null,
                role: element.role,
                name: element.name,
                selectorHint: element.selectorHint,
              }),
        outcome: result.outcome,
        browser: result.browser,
      };
    });
  }

  private async loadEvidenceFacts(scanId: string): Promise<{ count: number; preserved: boolean }> {
    const evidence = await this.prisma.evidence.findMany({ where: { scanId } });
    const preserved = evidence.every((item) =>
      existsSync(resolve(getEvidenceDir(), item.relativePath)),
    );
    return { count: evidence.length, preserved: evidence.length === 0 ? true : preserved };
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.cancelled || this.scanControl.isCancelled()) {
      throw new RegressionCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new RegressionTimeoutError();
    }
  }
}
