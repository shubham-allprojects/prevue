import { Injectable } from '@nestjs/common';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { isScanBrowser } from '../browser/scan-browser.js';
import { Prisma } from '../generated/prisma/client.js';
import { fingerprintFor, moduleForCheck } from '../findings/intelligence.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';

const ACTIONABLE = new Set(['fail', 'error', 'potential_issue']);
const COMPARE_MODULES = new Set(['browser', 'accessibility']);

@Injectable()
export class CrossBrowserCompareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scanControl: ScanControl,
  ) {}

  async execute(scanId: string): Promise<void> {
    this.scanControl.throwIfCancelled();
    const results = await this.prisma.testResult.findMany({ where: { scanId } });
    const grouped = new Map<string, typeof results>();
    for (const result of results) {
      if (
        !COMPARE_MODULES.has(moduleForCheck(result.checkId)) &&
        !result.checkId.startsWith('a11y.')
      ) {
        continue;
      }
      if (result.checkId === 'a11y.audit' || result.checkId === 'perf.audit') {
        continue;
      }
      const key = `${result.checkId}\0${result.target}`;
      const list = grouped.get(key) ?? [];
      list.push(result);
      grouped.set(key, list);
    }

    for (const group of grouped.values()) {
      this.scanControl.throwIfCancelled();
      const browsers = [...new Set(group.map((item) => item.browser).filter(isScanBrowser))];
      if (browsers.length < 2) {
        continue;
      }
      const outcomes = new Set(group.map((item) => item.outcome));
      if (outcomes.size < 2) {
        continue;
      }
      await this.recordDifference(scanId, group[0]!.checkId, group[0]!.target, group);
    }
  }

  private async recordDifference(
    scanId: string,
    checkId: string,
    target: string,
    group: Array<{ browser: string; outcome: string }>,
  ): Promise<void> {
    const summary = group
      .map((item) => `${item.browser}: ${item.outcome}`)
      .sort()
      .join('; ');
    const observation = `Browsers disagreed on ${checkId} for ${target}. Recorded outcomes: ${summary}.`;
    const fingerprint = fingerprintFor(checkId, target);
    const evidence = await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'correlation',
      fileName:
        `compat-${checkId}-${target}`.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) + '.json',
      contents: Buffer.from(
        JSON.stringify({
          checkId,
          target,
          routeUrl: target.split('#')[0],
          observation,
          steps: [
            `Open ${target.split('#')[0]}`,
            'Compare the recorded result in each scanned browser.',
          ],
          outcomes: group,
        }),
        'utf8',
      ),
      contentType: 'application/json',
    });

    const existing = await this.prisma.finding.findUnique({
      where: { scanId_fingerprint: { scanId, fingerprint } },
    });
    const title = `${checkId} differed across browsers on ${target.split('#')[0]}.`;
    try {
      const finding =
        existing ??
        (await this.prisma.finding.create({
          data: {
            scanId,
            fingerprint,
            classification: group.some((item) => ACTIONABLE.has(item.outcome))
              ? 'potential_issue'
              : 'untested_area',
            module: checkId.startsWith('a11y.') ? 'accessibility' : 'browser',
            severity: 'medium',
            title,
            status: 'open',
            evidenceNotes: JSON.stringify([observation]),
          },
        }));
      if (existing !== null) {
        await this.prisma.finding.update({
          where: { id: existing.id },
          data: {
            title,
            classification: 'potential_issue',
            evidenceNotes: JSON.stringify([
              observation,
              ...(existing.evidenceNotes ? safeNotes(existing.evidenceNotes) : []),
            ]),
          },
        });
      }
      if (evidence.id !== null) {
        await this.prisma.evidence.updateMany({
          where: { id: evidence.id },
          data: { findingId: finding.id },
        });
      }
      await this.attachBrowserEvidence(scanId, finding.id, checkId, target);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  private async attachBrowserEvidence(
    scanId: string,
    findingId: string,
    checkId: string,
    target: string,
  ): Promise<void> {
    const token = target.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 40);
    const evidence = await this.prisma.evidence.findMany({
      where: { scanId, findingId: null },
    });
    const matched = evidence.filter(
      (item) => item.relativePath.includes(checkId) && item.relativePath.includes(token),
    );
    if (matched.length === 0) {
      return;
    }
    await this.prisma.evidence.updateMany({
      where: { id: { in: matched.map((item) => item.id) } },
      data: { findingId },
    });
  }
}

function safeNotes(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function outcomesDisagree(results: Array<{ browser: string; outcome: string }>): boolean {
  const browsers = new Set(results.map((item) => item.browser));
  const outcomes = new Set(results.map((item) => item.outcome));
  return browsers.size > 1 && outcomes.size > 1;
}
