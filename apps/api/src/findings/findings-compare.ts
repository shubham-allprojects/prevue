import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CompareFindingsDto } from './dto/compare-findings.dto.js';
import type { ListFindingsDto } from './dto/list-findings.dto.js';
import type { FindingResponse } from './findings-response.types.js';
import { compareFingerprints } from './intelligence.js';

export async function compareFindings(
  prisma: PrismaService,
  query: CompareFindingsDto,
  findAll: (query: ListFindingsDto) => Promise<FindingResponse[]>,
): Promise<{
  scanId: string;
  baselineScanId: string;
  introduced: FindingResponse[];
  persistent: FindingResponse[];
  resolved: FindingResponse[];
  reopened: FindingResponse[];
}> {
  const scan = await prisma.scan.findUnique({ where: { id: query.scanId } });
  if (scan === null || scan.deletedAt !== null) {
    throw new NotFoundException(`Scan ${query.scanId} was not found.`);
  }
  const baselineScanId = query.baselineScanId ?? scan.parentScanId;
  if (baselineScanId === null || baselineScanId === undefined) {
    throw new BadRequestException('A baseline scan is required for comparison.');
  }
  const baseline = await prisma.scan.findUnique({ where: { id: baselineScanId } });
  if (baseline === null || baseline.deletedAt !== null) {
    throw new NotFoundException(`Scan ${baselineScanId} was not found.`);
  }
  if (baseline.targetApplicationId !== scan.targetApplicationId) {
    throw new BadRequestException(
      'Findings can only be compared across scans of the same application.',
    );
  }

  const currentFindings = await findAll({ scanId: scan.id });
  const baselineFindings = await findAll({ scanId: baselineScanId });
  const currentActionable = currentFindings.filter((finding) => finding.status !== 'resolved');
  const comparison = compareFingerprints(
    currentActionable.map((finding) => finding.fingerprint),
    baselineFindings.map((finding) => ({
      fingerprint: finding.fingerprint,
      status: finding.status,
    })),
  );
  const parentScanId = scan.parentScanId;
  if (parentScanId && parentScanId !== baselineScanId) {
    const parentFindings = await findAll({ scanId: parentScanId });
    const parentActionable = new Set(
      parentFindings
        .filter((finding) => finding.status !== 'resolved')
        .map((finding) => finding.fingerprint),
    );
    const returned = comparison.persistent.filter(
      (fingerprint) => !parentActionable.has(fingerprint),
    );
    comparison.persistent = comparison.persistent.filter((fingerprint) =>
      parentActionable.has(fingerprint),
    );
    comparison.reopened.push(...returned);
  }
  const resolvedCopies = currentFindings.filter((finding) => finding.comparison === 'resolved');

  return {
    scanId: scan.id,
    baselineScanId,
    introduced: currentActionable.filter((finding) =>
      comparison.introduced.includes(finding.fingerprint),
    ),
    persistent: currentActionable.filter((finding) =>
      comparison.persistent.includes(finding.fingerprint),
    ),
    reopened: currentActionable.filter((finding) =>
      comparison.reopened.includes(finding.fingerprint),
    ),
    resolved:
      resolvedCopies.length > 0
        ? resolvedCopies
        : baselineFindings.filter((finding) => comparison.resolved.includes(finding.fingerprint)),
  };
}
