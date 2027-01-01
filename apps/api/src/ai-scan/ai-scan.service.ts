import { Injectable } from '@nestjs/common';
import type { Page } from 'playwright';
import { registeredTrafficOrigins } from '../applications/target-url.js';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { FindingsService } from '../findings/findings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { persistAiExploration, readAiExplorationCheckpoint } from '../scans/scan-checkpoint-persist.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import type { AiExplorationCheckpoint } from '../scans/scan-orchestration.js';
import { isOpenAiConfigured, readAiScanBudgetUsd, readOpenAiModel } from '../openai/openai-config.js';
import { REDACTED_PREFIX, redactAndTruncate, redactSecrets, redactValue } from '../security/redact.js';
import { isConfirmedByReproduction } from './ai-scan.confirm.js';
import { findMatchingFinding, slugify } from './ai-scan.dedupe.js';
import { withBoundedRetry } from '../scans/scan-retry.js';
import {
  AiScanCancelledError,
  AiScanError,
  AiScanTimeoutError,
} from './ai-scan.errors.js';
import { resolveAiScanLimits } from './ai-scan.limits.js';
import { observationFingerprint, observePage } from './ai-scan.observe.js';
import { AiScanPlanner } from './ai-scan.planner.js';
import { isUnsafeLabel, syntheticValue } from './ai-scan.safety.js';
import type {
  AiNetworkEvent,
  AiObservation,
  AiPlannerAction,
  AiProposedFinding,
  AiRecordedAction,
  AiUsageSnapshot,
} from './ai-scan.types.js';

const INTERACTION_DELAY_MS = 350;

@Injectable()
export class AiScanService {
  private readonly planner = new AiScanPlanner();
  private cancelled = false;
  private inFlightScanId: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly playwright: PlaywrightSession,
    private readonly findingsService: FindingsService,
    private readonly scanControl: ScanControl,
  ) {}

  isBrowserOpen(): boolean {
    return this.playwright.isOpen();
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.playwright.cancel();
  }

  resetCancellation(): void {
    this.cancelled = false;
    this.playwright.resetCancellation();
  }

  async execute(
    scanId: string,
    startUrl: string,
    executionTimeoutMs: number,
    onProgress?: (completed: number, total: number) => Promise<void> | void,
  ): Promise<void> {
    if (this.inFlightScanId !== null) {
      throw new AiScanError('openai_service', 'An AI Advanced Scan is already using the exploration engine.');
    }
    if (process.env.AI_SCAN_SCRIPTED !== '1' && !isOpenAiConfigured()) {
      throw new AiScanError(
        'openai_not_configured',
        'AI Advanced Scanning is unavailable because OpenAI is not configured.',
      );
    }

    this.inFlightScanId = scanId;
    this.resetCancellation();
    const limits = resolveAiScanLimits();
    const origin = new URL(startUrl).origin;
    const startedAt = Date.now();
    const model = process.env.AI_SCAN_SCRIPTED === '1' ? 'scripted-planner' : readOpenAiModel();
    await this.prisma.aiScanUsage.upsert({
      where: { scanId },
      update: {
        model,
        budgetUsd: limits.budgetUsd,
        currentActivity: 'Starting AI exploration',
        stoppedReason: null,
      },
      create: {
        scanId,
        model,
        budgetUsd: limits.budgetUsd,
        currentActivity: 'Starting AI exploration',
      },
    });

    const consoleErrors: string[] = [];
    const network: AiNetworkEvent[] = [];
    const restored = await readAiExplorationCheckpoint(this.prisma, scanId);
    const usageSnapshot = await this.prisma.aiScanUsage.findUnique({ where: { scanId } });
    const visited = new Set<string>(restored?.visited ?? []);
    const recorded: AiRecordedAction[] = (restored?.recorded ?? []).map((item) => ({
      action: item.action as AiRecordedAction['action'],
      elementId: item.elementId,
      elementName: item.elementName,
      url: item.url,
      valueKind: item.valueKind as AiRecordedAction['valueKind'],
      value: item.value,
    }));
    let pagesExplored = restored?.pagesExplored ?? usageSnapshot?.pagesExplored ?? 0;
    let testsExecuted = restored?.testsExecuted ?? usageSnapshot?.testsExecuted ?? 0;
    let findingsDiscovered = usageSnapshot?.findingsDiscovered ?? 0;
    let scriptedStep = restored?.scriptedStep ?? 0;
    let lastAction: string | null = restored?.lastAction ?? null;
    let formProbeCompleted = restored?.formProbeCompleted === true;

    try {
      const page = await this.playwright.open(origin, {
        allowedOrigins: await this.allowedOriginsForScan(scanId, origin),
      });
      this.attachListeners(page, consoleErrors, network);
      await this.goto(page, startUrl);
      if (!visited.has(page.url())) {
        visited.add(page.url());
        pagesExplored += 1;
      }
      await this.prisma.aiScanUsage.update({
        where: { scanId },
        data: { pagesExplored },
      });
      await this.persistExploration(scanId, {
        formProbeCompleted,
        visited: [...visited],
        recorded,
        testsExecuted,
        pagesExplored,
        scriptedStep,
        lastAction,
        currentPlan: restored?.currentPlan ?? 'resume_from_start_url',
      });

      if (!formProbeCompleted) {
        const probed = await this.probeInvalidFormSubmission({
          scanId,
          startUrl,
          origin,
          page,
          recorded,
          consoleErrors,
          network,
          remainingFindings: limits.maxFindings - findingsDiscovered,
        });
        if (probed.tested) {
          testsExecuted += probed.testsExecuted;
        }
        if (probed.findingStored) {
          findingsDiscovered += 1;
        }
        formProbeCompleted = true;
        await this.prisma.aiScanUsage.update({
          where: { scanId },
          data: { testsExecuted, findingsDiscovered },
        });
        await this.persistExploration(scanId, {
          formProbeCompleted,
          visited: [...visited],
          recorded,
          testsExecuted,
          pagesExplored,
          scriptedStep,
          lastAction,
          currentPlan: 'form_probe_completed',
        });
      }

      for (let iteration = 0; iteration < limits.maxAiCalls + limits.maxInteractions; iteration += 1) {
        await this.checkpoint(scanId, startedAt, executionTimeoutMs);
        const usage = await this.readUsage(scanId);
        if (usage.callCount >= limits.maxAiCalls) {
          await this.setActivity(scanId, 'Stopped after reaching the AI call limit', 'call_limit');
          break;
        }
        if (usage.estimatedCostUsd >= limits.budgetUsd && process.env.AI_SCAN_SCRIPTED !== '1') {
          await this.setActivity(scanId, 'Stopped after reaching the per-scan AI budget', 'budget');
          break;
        }
        if (testsExecuted >= limits.maxInteractions) {
          await this.setActivity(scanId, 'Stopped after reaching the interaction limit', 'interaction_limit');
          break;
        }

        await this.setActivity(scanId, `Observing ${page.url()}`);
        const observation = await observePage(page, {
          consoleErrors,
          network,
          lastAction,
          maxChars: limits.observationChars,
        });
        const fingerprint = observationFingerprint(observation);
        const cached = this.planner.cached(fingerprint);
        const existing = await this.findingsService.findAll({ scanId });
        const planned = cached
          ? { action: cached, usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 }, model }
          : await withBoundedRetry(
              () =>
                this.planner.plan({
              origin,
              observation,
              existingFindingTitles: existing.map((finding) => finding.title),
              recentActions: recorded.map((item) => `${item.action}:${item.elementName ?? item.url ?? ''}`),
              remainingInteractions: limits.maxInteractions - testsExecuted,
              remainingPages: limits.maxPages - pagesExplored,
              maxOutputTokens: limits.maxOutputTokens,
              scriptedStep,
            }),
              { isCancelled: () => this.cancelled || this.scanControl.isCancelled() },
            );

        if (!cached) {
          this.planner.remember(fingerprint, planned.action);
          if (process.env.AI_SCAN_SCRIPTED !== '1') {
            await this.addUsage(scanId, planned.usage);
          } else {
            await this.prisma.aiScanUsage.update({
              where: { scanId },
              data: { callCount: { increment: 1 } },
            });
          }
        }

        const action = planned.action;
        await this.setActivity(scanId, action.reason);
        await this.persistExploration(scanId, {
          formProbeCompleted,
          visited: [...visited],
          recorded,
          testsExecuted,
          pagesExplored,
          scriptedStep,
          lastAction,
          currentPlan: `${action.action}:${action.reason}`,
        });
        if (action.action === 'stop') {
          await this.setActivity(scanId, 'AI exploration finished', usage.stoppedReason);
          break;
        }
        if (action.action === 'report' && action.finding) {
          const stored = await this.tryStoreFinding({
            scanId,
            startUrl,
            origin,
            page,
            observation,
            finding: action.finding,
            recorded,
            existing,
            remainingFindings: limits.maxFindings - findingsDiscovered,
            consoleErrors,
            network,
          });
          if (stored) {
            findingsDiscovered += 1;
            await this.prisma.aiScanUsage.update({
              where: { scanId },
              data: { findingsDiscovered },
            });
          }
          if (this.isAllowedUrl(observation.url, origin)) {
            await this.goto(page, observation.url);
          }
          scriptedStep += 1;
          await this.persistExploration(scanId, {
            formProbeCompleted,
            visited: [...visited],
            recorded,
            testsExecuted,
            pagesExplored,
            scriptedStep,
            lastAction,
            currentPlan: action.reason,
          });
          continue;
        }

        const executed = await this.executeAction(page, origin, observation, action, recorded);
        lastAction = executed.summary;
        testsExecuted += 1;
        scriptedStep += 1;
        await this.prisma.aiScanUsage.update({
          where: { scanId },
          data: { testsExecuted, pagesExplored },
        });
        if (executed.navigated) {
          const current = page.url();
          if (!visited.has(current) && pagesExplored < limits.maxPages) {
            visited.add(current);
            pagesExplored += 1;
          } else if (!visited.has(current) && pagesExplored >= limits.maxPages) {
            await this.goto(page, startUrl);
          }
          await this.prisma.aiScanUsage.update({
            where: { scanId },
            data: { pagesExplored },
          });
        }
        await this.persistExploration(scanId, {
          formProbeCompleted,
          visited: [...visited],
          recorded,
          testsExecuted,
          pagesExplored,
          scriptedStep,
          lastAction,
          currentPlan: lastAction,
        });
        await onProgress?.(testsExecuted, limits.maxInteractions);
        await delay(INTERACTION_DELAY_MS);
      }
    } catch (error) {
      if (error instanceof AiScanCancelledError || this.cancelled || this.scanControl.isCancelled()) {
        await this.setActivity(scanId, 'AI exploration cancelled', 'cancelled');
        throw new AiScanCancelledError();
      }
      if (error instanceof AiScanTimeoutError) {
        await this.setActivity(scanId, 'AI exploration timed out', 'timeout');
        throw error;
      }
      if (error instanceof AiScanError) {
        await this.setActivity(scanId, error.message, error.code);
        throw error;
      }
      const message = error instanceof Error ? error.message : 'AI exploration failed.';
      await this.setActivity(scanId, message, 'failed');
      throw error;
    } finally {
      await this.playwright.close().catch(() => undefined);
      this.inFlightScanId = null;
    }
  }

  async usageFor(scanId: string): Promise<AiUsageSnapshot | null> {
    const row = await this.prisma.aiScanUsage.findUnique({ where: { scanId } });
    if (row === null) {
      return null;
    }
    return {
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      estimatedCostUsd: row.estimatedCostUsd,
      callCount: row.callCount,
      budgetUsd: row.budgetUsd,
      pagesExplored: row.pagesExplored,
      testsExecuted: row.testsExecuted,
      findingsDiscovered: row.findingsDiscovered,
      currentActivity: row.currentActivity,
      stoppedReason: row.stoppedReason,
    };
  }

  private async probeInvalidFormSubmission(input: {
    scanId: string;
    startUrl: string;
    origin: string;
    page: Page;
    recorded: AiRecordedAction[];
    consoleErrors: string[];
    network: AiNetworkEvent[];
    remainingFindings: number;
  }): Promise<{ tested: boolean; testsExecuted: number; findingStored: boolean }> {
    await this.setActivity(input.scanId, 'Testing invalid form input');
    const observation = await observePage(input.page, {
      consoleErrors: input.consoleErrors,
      network: input.network,
      lastAction: null,
      maxChars: 900,
    });
    const field =
      observation.elements.find((element) => /email/i.test(element.name) && !element.unsafe) ??
      observation.elements.find(
        (element) => (element.tag === 'input' || element.tag === 'textarea') && !element.unsafe,
      );
    const submit = observation.elements.find(
      (element) => /send|submit|save|continue/i.test(element.name) && !element.unsafe,
    );
    if (field === undefined || submit === undefined) {
      return { tested: false, testsExecuted: 0, findingStored: false };
    }

    const invalidValue = syntheticValue(field.name, 'invalid');
    await input.page.locator(`[data-prevue-ai-id="${field.id}"]`).first().fill(invalidValue, { timeout: 4000 });
    input.recorded.push({
      action: 'fill',
      elementId: field.id,
      elementName: field.name,
      valueKind: 'invalid',
      value: invalidValue,
    });
    await input.page.locator(`[data-prevue-ai-id="${submit.id}"]`).first().click({ timeout: 4000 });
    await input.page.waitForLoadState('domcontentloaded').catch(() => undefined);
    input.recorded.push({ action: 'click', elementId: submit.id, elementName: submit.name });
    await delay(INTERACTION_DELAY_MS);

    const after = await observePage(input.page, {
      consoleErrors: input.consoleErrors,
      network: input.network,
      lastAction: `Submitted invalid value in ${field.name}`,
      maxChars: 900,
    });
    const accepted =
      /thanks|success|received|submitted|saved/i.test(after.visibleText) &&
      !/invalid|error|required|must be/i.test(after.visibleText);
    if (!accepted) {
      return { tested: true, testsExecuted: 2, findingStored: false };
    }

    const existing = await this.findingsService.findAll({ scanId: input.scanId });
    const stored = await this.tryStoreFinding({
      scanId: input.scanId,
      startUrl: input.startUrl,
      origin: input.origin,
      page: input.page,
      observation: after,
      finding: {
        title: `${field.name} form accepts invalid input`,
        severity: 'medium',
        classification: 'confirmed_defect',
        expectedBehavior: `The form should reject an invalid ${field.name} value and keep the user on the form.`,
        actualBehavior: `The form showed a success state after ${invalidValue} was submitted in ${field.name}.`,
        reproductionSteps: [
          `Open ${after.url}`,
          `Enter ${invalidValue} in ${field.name}`,
          `Click ${submit.name}`,
          'Observe the success message',
        ],
        suggestedFix: `Validate ${field.name} before accepting the form.`,
      },
      recorded: input.recorded,
      existing,
      remainingFindings: input.remainingFindings,
      consoleErrors: input.consoleErrors,
      network: input.network,
    });
    return { tested: true, testsExecuted: 2, findingStored: stored };
  }

  private async executeAction(
    page: Page,
    origin: string,
    observation: AiObservation,
    action: AiPlannerAction,
    recorded: AiRecordedAction[],
  ): Promise<{ summary: string; navigated: boolean }> {
    if (action.action === 'navigate') {
      const target = this.originalUrl(action.url ?? '', observation);
      if (!this.isAllowedUrl(target, origin)) {
        return { summary: `Blocked navigation outside the application origin: ${target}`, navigated: false };
      }
      await this.goto(page, target);
      recorded.push({ action: 'navigate', url: target });
      return { summary: `Navigated to ${target}`, navigated: true };
    }

    const element = observation.elements.find((item) => item.id === action.elementId);
    if (element === undefined) {
      return { summary: 'Skipped an action because the target element was not visible.', navigated: false };
    }
    if (element.unsafe || isUnsafeLabel(element.name) || isUnsafeLabel(element.href)) {
      return { summary: `Blocked unsafe interaction with ${element.name}`, navigated: false };
    }

    const locator = page.locator(`[data-prevue-ai-id="${element.id}"]`).first();
    if (action.action === 'fill') {
      const kind = action.valueKind ?? 'valid';
      const value = kind === 'empty' ? '' : syntheticValue(element.name, kind === 'invalid' ? 'invalid' : 'valid');
      await locator.fill(value, { timeout: 4000 });
      recorded.push({ action: 'fill', elementId: element.id, elementName: element.name, valueKind: kind, value });
      return { summary: `Filled ${element.name} with a synthetic ${kind} value`, navigated: false };
    }

    const before = page.url();
    await locator.click({ timeout: 4000 });
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    recorded.push({
      action: action.action === 'submit' ? 'submit' : 'click',
      elementId: element.id,
      elementName: element.name,
    });
    return {
      summary: `Clicked ${element.name}`,
      navigated: page.url() !== before,
    };
  }

  // OpenAI only sees redacted links, so a chosen link is mapped back to the real one on the page.
  private originalUrl(url: string, observation: AiObservation): string {
    if (!url.includes(REDACTED_PREFIX)) {
      return url;
    }
    return observation.elements.find((element) => element.href !== null && redactSecrets(element.href) === url)?.href ?? url;
  }

  private async tryStoreFinding(input: {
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

    const reproduced = await this.reproduce(input.startUrl, input.origin, input.recorded, input.finding);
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
            ? ['Prevue blocked requests to unregistered addresses while reproducing this, which may have caused it.']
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

  private async enrichExistingFinding(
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
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
      } catch {
        return [];
      }
    })();
    if (!assumptions.some((item) => item.includes('AI confirmed'))) {
      assumptions.push(`AI confirmed this existing finding: ${redactSecrets(finding.actualBehavior)}`);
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
    await this.prisma.evidence.create({
      data: {
        scanId: existing.scanId,
        findingId,
        type: 'screenshot',
        ...screenshot,
        redacted: true,
      },
    }).catch(() => undefined);
  }

  private async reproduce(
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
    const visibleText = ((await page.locator('body').innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ');
    const screenshot = await takeRedactedScreenshot(page);
    const blockedDependencies = this.playwright.blockedDependencyCount() - blockedBefore;
    const confirmed = isConfirmedByReproduction({
      actualBehavior: finding.actualBehavior,
      visibleText,
      consoleErrors,
      network,
      submittedInvalidValue: recorded.some((step) => step.action === 'fill' && step.valueKind === 'invalid'),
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

  private attachListeners(page: Page, consoleErrors: string[], network: AiNetworkEvent[]): void {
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

  private async allowedOriginsForScan(scanId: string, origin: string): Promise<string[]> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: { targetApplication: true },
    });
    return registeredTrafficOrigins(origin, scan?.targetApplication.apiBaseUrl ?? null);
  }

  private async persistExploration(scanId: string, exploration: AiExplorationCheckpoint): Promise<void> {
    await persistAiExploration(this.prisma, scanId, exploration);
  }

  private async checkpoint(scanId: string, startedAt: number, timeoutMs: number): Promise<void> {
    if (this.cancelled || this.playwright.isCancelled() || this.scanControl.isCancelled()) {
      throw new AiScanCancelledError();
    }
    await this.scanControl.checkpoint(scanId);
    if (scanTimedOut(startedAt, timeoutMs, this.scanControl.pausedDurationMs())) {
      throw new AiScanTimeoutError();
    }
  }

  private async readUsage(scanId: string) {
    return this.prisma.aiScanUsage.findUniqueOrThrow({ where: { scanId } });
  }

  private async addUsage(
    scanId: string,
    usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number },
  ): Promise<void> {
    const current = await this.readUsage(scanId);
    const estimatedCostUsd = current.estimatedCostUsd + usage.estimatedCostUsd;
    await this.prisma.aiScanUsage.update({
      where: { scanId },
      data: {
        inputTokens: current.inputTokens + usage.inputTokens,
        outputTokens: current.outputTokens + usage.outputTokens,
        estimatedCostUsd,
        callCount: current.callCount + 1,
      },
    });
  }

  private async setActivity(scanId: string, currentActivity: string, stoppedReason?: string | null): Promise<void> {
    await this.prisma.aiScanUsage.updateMany({
      where: { scanId },
      data: {
        currentActivity: redactSecrets(currentActivity),
        ...(stoppedReason !== undefined ? { stoppedReason } : {}),
      },
    });
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function defaultAiScanBudget(): number {
  return readAiScanBudgetUsd();
}
