import { Injectable } from '@nestjs/common';
import type { Page } from 'playwright';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { redactAndTruncate, redactSecrets, redactValue } from '../security/redact.js';
import { isConfirmedByReproduction } from './ai-scan.confirm.js';
import { findMatchingFinding, slugify } from './ai-scan.dedupe.js';
import { observePage } from './ai-scan.observe.js';
import type {
  AiNetworkEvent,
  AiObservation,
  AiProposedFinding,
  AiRecordedAction,
} from './ai-scan.types.js';

@Injectable()
export class AiFindingStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly playwright: PlaywrightSession,
  ) {}

  async tryStoreFinding(input: {
    scanId: string;
    startUrl: string;
    origin: string;
    page: Page;
    observation: AiObservation;
    finding: AiProposedFinding;
    recorded: AiRecordedAction[];
    existing: Array<{
      id: string;
      title: string;
      fingerprint: string;
      affectedUrl: string | null;
      actualBehavior?: string;
      assumptions?: string[];
    }>;
    remainingFindings: number;
    consoleErrors: string[];
    network: AiNetworkEvent[];
  }): Promise<boolean> {
    if (input.remainingFindings <= 0) {
      return false;
    }
    const affectedUrl = input.observation.url;
    const match = findMatchingFinding(
      {
        title: input.finding.title,
        affectedUrl,
        actualBehavior: input.finding.actualBehavior,
      },
      input.existing,
    );

    const reproduced = await this.reproduce(
      input.startUrl,
      input.origin,
      input.recorded,
      input.finding,
    );
    if (!reproduced.ok) {
      return false;
    }

    if (match !== null && match.id) {
      await this.enrichExistingFinding(match.id, input.scanId, reproduced, input.finding);
      return false;
    }

    const proposed = redactValue(input.finding);
    const storedUrl = redactSecrets(affectedUrl);
    const fingerprint = `ai.explore:${storedUrl}#${slugify(proposed.title)}`;
    const resultTarget = `${storedUrl}#${slugify(proposed.title)}`;
    const existingFingerprint = await this.prisma.finding.findUnique({
      where: { scanId_fingerprint: { scanId: input.scanId, fingerprint } },
    });
    if (existingFingerprint !== null) {
      return false;
    }

    const finding = await this.prisma.finding.create({
      data: {
        scanId: input.scanId,
        fingerprint,
        classification: reproduced.confirmed ? proposed.classification : 'potential_issue',
        module: 'ai',
        severity: proposed.severity,
        title: proposed.title,
        rootCause: proposed.actualBehavior,
        assumptions: JSON.stringify([
          `expected: ${proposed.expectedBehavior}`,
          `actual: ${proposed.actualBehavior}`,
          ...(proposed.suggestedFix ? [`fix: ${proposed.suggestedFix}`] : []),
          ...(reproduced.blockedDependencies > 0
            ? [
                'Prevue blocked requests to unregistered addresses while reproducing this, which may have caused it.',
              ]
            : []),
          reproduced.confirmed
            ? 'classification: confirmed after reproduction'
            : 'classification: suspicious behaviour requiring manual verification',
        ]),
        reproductionSteps: JSON.stringify(proposed.reproductionSteps),
        evidenceNotes: JSON.stringify([proposed.actualBehavior]),
      },
    });

    const screenshot = storeEvidenceFile(
      input.scanId,
      `ai-explore-${finding.id}.png`,
      reproduced.screenshot,
      'image/png',
    );
    const snapshot = storeEvidenceFile(
      input.scanId,
      `ai-explore-${finding.id}.json`,
      Buffer.from(
        JSON.stringify({
          pageUrl: storedUrl,
          afterText: reproduced.visibleText,
          steps: proposed.reproductionSteps,
          consoleErrors: reproduced.consoleErrors,
          network: reproduced.network,
        }),
      ),
      'application/json',
    );
    const evidenceRows = [
      await this.prisma.evidence.create({
        data: {
          scanId: input.scanId,
          findingId: finding.id,
          type: 'screenshot',
          ...screenshot,
          redacted: true,
        },
      }),
      await this.prisma.evidence.create({
        data: {
          scanId: input.scanId,
          findingId: finding.id,
          type: 'snapshot',
          ...snapshot,
          redacted: true,
        },
      }),
    ];
    if (reproduced.network[0]) {
      const networkFile = storeEvidenceFile(
        input.scanId,
        `ai-explore-${finding.id}-network.json`,
        Buffer.from(JSON.stringify({ ...reproduced.network[0], routeUrl: storedUrl })),
        'application/json',
      );
      evidenceRows.push(
        await this.prisma.evidence.create({
          data: {
            scanId: input.scanId,
            findingId: finding.id,
            type: 'network',
            ...networkFile,
            redacted: true,
          },
        }),
      );
    }

    await this.prisma.testResult.upsert({
      where: {
        scanId_checkId_target: {
          scanId: input.scanId,
          checkId: 'ai.explore',
          target: resultTarget,
        },
      },
      update: { outcome: reproduced.confirmed ? 'fail' : 'potential_issue' },
      create: {
        scanId: input.scanId,
        checkId: 'ai.explore',
        target: resultTarget,
        outcome: reproduced.confirmed ? 'fail' : 'potential_issue',
      },
    });
    void evidenceRows;
    return true;
  }

  async enrichExistingFinding(
    findingId: string,
    aiScanId: string,
    reproduced: {
      screenshot: Buffer;
      visibleText: string;
      consoleErrors: string[];
      network: AiNetworkEvent[];
    },
    finding: AiProposedFinding,
  ): Promise<void> {
    const existing = await this.prisma.finding.findUnique({ where: { id: findingId } });
    if (existing === null) {
      return;
    }
    const assumptions = (() => {
      try {
        const parsed = JSON.parse(existing.assumptions ?? '[]') as unknown;
        return Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === 'string')
          : [];
      } catch {
        return [];
      }
    })();
    if (!assumptions.some((item) => item.includes('AI confirmed'))) {
      assumptions.push(
        `AI confirmed this existing finding: ${redactSecrets(finding.actualBehavior)}`,
      );
    }
    await this.prisma.finding.update({
      where: { id: findingId },
      data: { assumptions: JSON.stringify(assumptions) },
    });
    const screenshot = storeEvidenceFile(
      existing.scanId,
      `ai-confirm-${aiScanId}-${findingId}.png`,
      reproduced.screenshot,
      'image/png',
    );
    await this.prisma.evidence
      .create({
        data: {
          scanId: existing.scanId,
          findingId,
          type: 'screenshot',
          ...screenshot,
          redacted: true,
        },
      })
      .catch(() => undefined);
  }

  async reproduce(
    startUrl: string,
    origin: string,
    recorded: AiRecordedAction[],
    finding: AiProposedFinding,
  ): Promise<{
    ok: boolean;
    confirmed: boolean;
    blockedDependencies: number;
    screenshot: Buffer;
    visibleText: string;
    consoleErrors: string[];
    network: AiNetworkEvent[];
  }> {
    const page = this.playwright.requirePage();
    const blockedBefore = this.playwright.blockedDependencyCount();
    const consoleErrors: string[] = [];
    const network: AiNetworkEvent[] = [];
    this.attachListeners(page, consoleErrors, network);
    await this.goto(page, startUrl);
    const observation = await observePage(page, {
      consoleErrors,
      network,
      lastAction: null,
      maxChars: 900,
    });
    for (const step of recorded) {
      if (step.action === 'navigate' && step.url && this.isAllowedUrl(step.url, origin)) {
        await this.goto(page, step.url);
        continue;
      }
      const current = await observePage(page, {
        consoleErrors,
        network,
        lastAction: null,
        maxChars: 900,
      });
      const match =
        current.elements.find((element) => element.name === step.elementName) ??
        current.elements.find((element) => element.id === step.elementId);
      if (match === undefined || match.unsafe) {
        continue;
      }
      const locator = page.locator(`[data-prevue-ai-id="${match.id}"]`).first();
      if (step.action === 'fill') {
        await locator.fill(step.value ?? '', { timeout: 4000 }).catch(() => undefined);
      } else {
        await locator.click({ timeout: 4000 }).catch(() => undefined);
        await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      }
      await delay(150);
    }
    void observation;
    const visibleText = (
      (await page
        .locator('body')
        .innerText()
        .catch(() => '')) ?? ''
    ).replace(/\s+/g, ' ');
    const screenshot = await takeRedactedScreenshot(page);
    const blockedDependencies = this.playwright.blockedDependencyCount() - blockedBefore;
    const confirmed = isConfirmedByReproduction({
      actualBehavior: finding.actualBehavior,
      visibleText,
      consoleErrors,
      network,
      submittedInvalidValue: recorded.some(
        (step) => step.action === 'fill' && step.valueKind === 'invalid',
      ),
      blockedDependencies,
    });
    return {
      ok: confirmed || visibleText.length > 0,
      confirmed,
      blockedDependencies,
      screenshot,
      visibleText: redactAndTruncate(visibleText, 900),
      consoleErrors,
      network,
    };
  }

  attachListeners(page: Page, consoleErrors: string[], network: AiNetworkEvent[]): void {
    page.removeAllListeners('console');
    page.removeAllListeners('pageerror');
    page.removeAllListeners('response');
    page.removeAllListeners('requestfailed');
    page.on('console', (message) => {
      if (message.type() === 'error' && !this.playwright.isBlockedUrl(message.location().url)) {
        consoleErrors.push(redactAndTruncate(message.text(), 180));
      }
    });
    page.on('pageerror', (error) => {
      consoleErrors.push(redactAndTruncate(error.message, 180));
    });
    page.on('response', (response) => {
      const blocked = this.playwright.wasBlocked(response.request());
      network.push({
        method: response.request().method(),
        url: redactSecrets(response.url()),
        status: blocked ? null : response.status(),
        failed: !blocked && response.status() >= 400,
        ...(blocked ? { blocked } : {}),
      });
    });
    page.on('requestfailed', (request) => {
      const blocked = this.playwright.wasBlocked(request);
      network.push({
        method: request.method(),
        url: redactSecrets(request.url()),
        status: null,
        failed: !blocked,
        ...(blocked ? { blocked } : {}),
      });
    });
  }

  private async goto(page: Page, url: string): Promise<void> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10_000 });
  }

  private isAllowedUrl(value: string, origin: string): boolean {
    try {
      const parsed = new URL(value, origin);
      return parsed.origin === origin;
    } catch {
      return false;
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
