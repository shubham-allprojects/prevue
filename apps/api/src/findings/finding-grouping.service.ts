import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { visibleFindingComparisonWhere } from './findings-list-where.js';
import { findingAffectedUrl } from './handoff.js';
import {
  affectedUrls,
  groupFindings,
  groupedClassification,
  groupedSeverity,
  type FindingGroup,
} from './finding-grouping.js';
import type { GroupableFinding } from './finding-signature.js';
import { assessScanHealth, type ScanHealthSummary } from '../scans/scan-health.js';

export type GroupedFindingFields = {
  groupKey: string;
  occurrenceCount: number;
  affectedUrls: string[];
  occurrenceIds: string[];
};

@Injectable()
export class FindingGroupingService {
  constructor(private readonly prisma: PrismaService) {}

  async loadScanFindings(scanIds: string[]): Promise<GroupableFinding[]> {
    if (scanIds.length === 0) {
      return [];
    }
    const findings = await this.prisma.finding.findMany({
      where: { scanId: { in: scanIds }, ...visibleFindingComparisonWhere() },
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
        rootCause: true,
        evidenceNotes: true,
      },
    });
    return findings.map((finding) => ({
      ...finding,
      affectedUrl: findingAffectedUrl(finding.fingerprint),
    }));
  }

  group<T extends GroupableFinding>(findings: T[]): Array<FindingGroup<T>> {
    const byScan = new Map<string, T[]>();
    for (const finding of findings) {
      const current = byScan.get(finding.scanId) ?? [];
      current.push(finding);
      byScan.set(finding.scanId, current);
    }
    return [...byScan.values()].flatMap((scanFindings) => groupFindings(scanFindings));
  }

  fieldsFor<T extends GroupableFinding>(group: FindingGroup<T>): GroupedFindingFields {
    return {
      groupKey: group.key,
      occurrenceCount: group.occurrences.length,
      affectedUrls: affectedUrls(group.occurrences),
      occurrenceIds: group.occurrences.map((item) => item.id),
    };
  }

  async countProblems(scanIds: string[]): Promise<number> {
    const findings = await this.loadScanFindings(scanIds);
    return this.group(findings).length;
  }

  async healthForScan(input: {
    scanId: string;
    standardScanId: string | null;
    status: string;
    failureReason: string | null;
  }): Promise<ScanHealthSummary> {
    const scanIds = input.standardScanId ? [input.scanId, input.standardScanId] : [input.scanId];
    const groups = this.group(await this.loadScanFindings(scanIds)).map((group) => ({
      severity: groupedSeverity(group.occurrences),
      classification: groupedClassification(group.occurrences),
      occurrenceCount: group.occurrences.length,
    }));
    return assessScanHealth({
      status: input.status,
      failureReason: input.failureReason,
      groups,
    });
  }
}
