import type { Page } from 'playwright';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import {
  failureMessage,
  fillWithRecovery,
  gotoWithRecovery,
} from '../browser-testing/browser-recovery.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { redactAndTruncate, redactSecrets } from '../security/redact.js';
import { slugify } from './ai-scan.dedupe.js';
import { isUnsafeLabel, syntheticValue } from './ai-scan.safety.js';
import type { SuggestedScenario } from './ai-scan.scenarios.js';

type ScenarioStatus = 'executed' | 'not executed' | 'unsafe' | 'unsupported' | 'inconclusive';

type ScenarioResult = {
  executed: boolean;
  defect: boolean;
  status: ScenarioStatus;
  observation: string;
  url: string;
  consoleErrors: string[];
  network: Array<{ method: string; url: string; status: number | null }>;
};

export async function executeSuggestedScenarios(input: {
  prisma: PrismaService;
  scanId: string;
  standardScanId: string | null;
  page: Page;
  origin: string;
  scenarios: SuggestedScenario[];
}): Promise<void> {
  for (const scenario of input.scenarios) {
    const startUrl = scenario.steps[0]?.replace(/^Open\s+/i, '').trim();
    if (startUrl !== undefined && startUrl.startsWith(input.origin)) {
      await gotoWithRecovery(input.page, startUrl, 10_000).catch(() => undefined);
    }
    const result = await runScenario(input.page, input.origin, scenario);
    await recordScenarioResult(
      input.prisma,
      input.scanId,
      input.standardScanId,
      input.page,
      scenario,
      result,
    );
  }
}

async function runScenario(
  page: Page,
  origin: string,
  scenario: SuggestedScenario,
): Promise<ScenarioResult> {
  const consoleErrors: string[] = [];
  const network: ScenarioResult['network'] = [];
  const onConsole = (message: { type: () => string; text: () => string }) => {
    if (message.type() === 'error') {
      consoleErrors.push(redactAndTruncate(message.text(), 180));
    }
  };
  const onResponse = (response: {
    request: () => { method: () => string };
    url: () => string;
    status: () => number;
  }) => {
    network.push({
      method: response.request().method(),
      url: redactSecrets(response.url()),
      status: response.status(),
    });
  };
  page.on('console', onConsole);
  page.on('response', onResponse);
  try {
    const url = page.url();
    const outcome = /invalid data/i.test(scenario.title)
      ? await runFormScenario(page, url)
      : /search and filter/i.test(scenario.title)
        ? await runSearchScenario(page, origin, url)
        : /leave the page/i.test(scenario.title)
          ? await runNavigationScenario(page, origin, url)
          : /recover from the recorded error/i.test(scenario.title)
            ? await runRecoverScenario(page, url, consoleErrors, network)
            : {
                executed: false,
                defect: false,
                status: 'unsupported' as const,
                observation: 'This suggested scenario is not supported for automatic execution.',
                url,
              };
    return { ...outcome, consoleErrors, network: network.slice(0, 12) };
  } catch (error) {
    return {
      executed: false,
      defect: false,
      status: 'inconclusive',
      observation: `Scenario execution stopped after a recoverable failure: ${failureMessage(error)}.`,
      url: page.url(),
      consoleErrors,
      network: network.slice(0, 12),
    };
  } finally {
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
}

async function runFormScenario(
  page: Page,
  url: string,
): Promise<Omit<ScenarioResult, 'consoleErrors' | 'network'>> {
  const field = page.locator('input[type="email"], input[name*="email" i], textarea').first();
  const submit = page.getByRole('button', { name: /send|submit|save|continue/i }).first();
  if ((await field.count()) === 0 || (await submit.count()) === 0) {
    return {
      executed: false,
      defect: false,
      status: 'not executed',
      observation: 'No safe form field and submit control were visible.',
      url,
    };
  }
  const name = (await field.getAttribute('name')) ?? 'email';
  const submitName = (await submit.innerText().catch(() => '')) || 'submit';
  if (isUnsafeLabel(name) || isUnsafeLabel(submitName)) {
    return {
      executed: false,
      defect: false,
      status: 'unsafe',
      observation: 'The form looked sensitive or destructive and was skipped.',
      url,
    };
  }
  await fillWithRecovery(field, syntheticValue(name, 'invalid'), 4000);
  await submit.click({ timeout: 4000 });
  await page.waitForTimeout(300);
  const afterInvalid = await page.locator('body').innerText();
  const acceptedInvalid =
    /thanks|success|received|submitted|saved/i.test(afterInvalid) &&
    !/invalid|error|required|must be/i.test(afterInvalid);
  await fillWithRecovery(field, syntheticValue(name, 'valid'), 4000).catch(() => undefined);
  await submit.click({ timeout: 4000 }).catch(() => undefined);
  return {
    executed: true,
    defect: acceptedInvalid,
    status: acceptedInvalid ? 'executed' : 'executed',
    observation: acceptedInvalid
      ? `The form accepted ${syntheticValue(name, 'invalid')} and showed a success state.`
      : 'The form rejected the invalid value or did not show a success state.',
    url: page.url(),
  };
}

async function runSearchScenario(
  page: Page,
  origin: string,
  url: string,
): Promise<Omit<ScenarioResult, 'consoleErrors' | 'network'>> {
  const field = page.getByRole('textbox', { name: /search|filter/i }).first();
  if ((await field.count()) === 0) {
    return {
      executed: false,
      defect: false,
      status: 'not executed',
      observation: 'No search field was visible.',
      url,
    };
  }
  await fillWithRecovery(field, 'prevue', 4000);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const filter = page.locator('select, [role="combobox"]').first();
  if ((await filter.count()) > 0) {
    const option = filter.locator('option').nth(1);
    const value = (await option.getAttribute('value').catch(() => null)) ?? null;
    if (value !== null) {
      await filter.selectOption(value, { timeout: 4000 }).catch(() => undefined);
    }
  }
  const result = page.locator('a[href]').first();
  if ((await result.count()) > 0) {
    const href = await result.getAttribute('href');
    if (href !== null) {
      const next = new URL(href, page.url()).toString();
      if (next.startsWith(origin)) {
        await gotoWithRecovery(page, next, 8000).catch(() => undefined);
      }
    }
  }
  const body = await page.locator('body').innerText().catch(() => '');
  if (body.trim() === '') {
    return {
      executed: true,
      defect: true,
      status: 'executed',
      observation: 'Search and filter left the page empty.',
      url: page.url(),
    };
  }
  return {
    executed: true,
    defect: false,
    status: 'executed',
    observation: 'Search, filter, and result navigation were exercised. No confirmed defect was observed.',
    url: page.url(),
  };
}

async function runNavigationScenario(
  page: Page,
  origin: string,
  url: string,
): Promise<Omit<ScenarioResult, 'consoleErrors' | 'network'>> {
  const field = page.locator('input[type="text"], input[type="search"], textarea').first();
  let remembered: string | null = null;
  if ((await field.count()) > 0) {
    const name = (await field.getAttribute('name')) ?? 'field';
    if (!isUnsafeLabel(name)) {
      remembered = 'prevue-state';
      await fillWithRecovery(field, remembered, 4000).catch(() => {
        remembered = null;
      });
    }
  }
  const href = await page
    .locator('a[href]')
    .evaluateAll(
      (anchors, currentOrigin) =>
        anchors
          .map((anchor) => (anchor as HTMLAnchorElement).href)
          .find((value) => value.startsWith(String(currentOrigin)) && value !== location.href),
      origin,
    )
    .catch(() => undefined);
  if (href === undefined) {
    return {
      executed: false,
      defect: false,
      status: 'not executed',
      observation: 'No related page link was visible.',
      url,
    };
  }
  const start = page.url();
  await gotoWithRecovery(page, href, 8000);
  await page.goBack({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => undefined);
  const returned = page.url() === start;
  let stateKept = true;
  if (returned && remembered !== null && (await field.count()) > 0) {
    const current = await field.inputValue().catch(() => '');
    stateKept = current === remembered || current === '';
  }
  if (!returned) {
    return {
      executed: true,
      defect: true,
      status: 'executed',
      observation: `Back navigation returned ${page.url()} instead of ${start}.`,
      url: start,
    };
  }
  return {
    executed: true,
    defect: false,
    status: stateKept ? 'executed' : 'inconclusive',
    observation: stateKept
      ? 'Back navigation returned to the starting page.'
      : 'Back navigation returned, but the earlier field value was not restored.',
    url: start,
  };
}

async function runRecoverScenario(
  page: Page,
  url: string,
  consoleErrors: string[],
  network: ScenarioResult['network'],
): Promise<Omit<ScenarioResult, 'consoleErrors' | 'network'>> {
  const before = await page.locator('body').innerText().catch(() => '');
  try {
    await gotoWithRecovery(page, url, 10_000);
  } catch (error) {
    return {
      executed: true,
      defect: true,
      status: 'executed',
      observation: `Reloading ${url} failed after the recorded error: ${
        error instanceof Error ? error.message.split('\n')[0] : 'reload failed'
      }.`,
      url,
    };
  }
  await page.waitForTimeout(300);
  const after = await page.locator('body').innerText().catch(() => '');
  const explained = /error|failed|sorry|try again|unavailable|problem/i.test(after);
  const stillBroken =
    after.trim() === '' ||
    ((consoleErrors.length > 0 || network.some((item) => (item.status ?? 0) >= 400)) &&
      !explained &&
      after === before);
  if (stillBroken && after.trim() === '') {
    return {
      executed: true,
      defect: true,
      status: 'executed',
      observation: 'The page stayed empty after reloading the recorded error state.',
      url: page.url(),
    };
  }
  if (stillBroken) {
    return {
      executed: true,
      defect: false,
      status: 'inconclusive',
      observation:
        'The recorded error was still present after reload, and the page did not explain the failure.',
      url: page.url(),
    };
  }
  return {
    executed: true,
    defect: false,
    status: 'executed',
    observation: explained
      ? 'The page explained the recorded error after reload.'
      : 'The page reloaded after the recorded error state.',
    url: page.url(),
  };
}

async function recordScenarioResult(
  prisma: PrismaService,
  scanId: string,
  standardScanId: string | null,
  page: Page,
  scenario: SuggestedScenario,
  result: ScenarioResult,
): Promise<void> {
  const suggestion = await prisma.finding.findFirst({
    where: { scanId, title: scenario.title },
  });
  if (suggestion !== null) {
    await prisma.finding.update({
      where: { id: suggestion.id },
      data: {
        classification: 'untested_area',
        severity: 'informational',
        rootCause: result.executed
          ? 'Suggested scenario was executed. It remains informational unless a separate confirmed finding was stored.'
          : `Suggested scenario was ${result.status}.`,
        assumptions: JSON.stringify([
          'classification: suggested scenario',
          `execution: ${result.status}`,
          `actual: ${result.observation}`,
        ]),
      },
    });
    if (result.executed) {
      const image = await takeRedactedScreenshot(page).catch(() => null);
      if (image !== null) {
        await persistEvidenceFile(prisma, {
          scanId,
          findingId: suggestion.id,
          type: 'screenshot',
          fileName: `ai-scenario-suggestion-${suggestion.id}.png`,
          contents: image,
          contentType: 'image/png',
        });
      }
      await persistEvidenceFile(prisma, {
        scanId,
        findingId: suggestion.id,
        type: 'snapshot',
        fileName: `ai-scenario-suggestion-${suggestion.id}.json`,
        contents: Buffer.from(
          JSON.stringify({
            pageUrl: redactSecrets(result.url),
            observation: redactAndTruncate(result.observation, 500),
            status: result.status,
            steps: scenario.steps,
            consoleErrors: result.consoleErrors,
            network: result.network,
          }),
        ),
        contentType: 'application/json',
      });
    }
  }

  if (!result.defect) {
    return;
  }

  const relatedScanIds = standardScanId === null ? [scanId] : [scanId, standardScanId];
  const existing = await prisma.finding.findMany({
    where: { scanId: { in: relatedScanIds } },
    select: { title: true, classification: true },
  });
  const alreadyConfirmed = existing.some((finding) => {
    if (finding.classification === 'untested_area') {
      return false;
    }
    if (/invalid data/i.test(scenario.title) && /invalid/i.test(finding.title)) {
      return true;
    }
    if (/leave the page/i.test(scenario.title) && /back or forward|back navigation/i.test(finding.title)) {
      return true;
    }
    if (/search and filter/i.test(scenario.title) && /search/i.test(finding.title)) {
      return true;
    }
    if (/recover from the recorded error/i.test(scenario.title) && /reload|recover/i.test(finding.title)) {
      return true;
    }
    return false;
  });
  if (alreadyConfirmed) {
    return;
  }

  const fingerprint = `ai.scenario-result:${result.url}#${slugify(scenario.title)}`;
  try {
    const finding = await prisma.finding.create({
      data: {
        scanId,
        fingerprint,
        classification: 'confirmed_defect',
        module: 'ai',
        severity: 'medium',
        title: scenario.title.replace(/^Suggested scenario:\s*/i, 'Executed scenario found: '),
        rootCause: result.observation,
        assumptions: JSON.stringify([
          'expected: The workflow should complete safely or explain the failure.',
          `actual: ${result.observation}`,
          'classification: confirmed after scenario execution',
        ]),
        reproductionSteps: JSON.stringify(scenario.steps),
        evidenceNotes: JSON.stringify([
          result.observation,
          ...result.consoleErrors.map((item) => `Console: ${item}`),
        ]),
      },
    });
    const image = await takeRedactedScreenshot(page).catch(() => null);
    if (image !== null) {
      await persistEvidenceFile(prisma, {
        scanId,
        findingId: finding.id,
        type: 'screenshot',
        fileName: `ai-scenario-${finding.id}.png`,
        contents: image,
        contentType: 'image/png',
      });
    }
    await persistEvidenceFile(prisma, {
      scanId,
      findingId: finding.id,
      type: 'snapshot',
      fileName: `ai-scenario-${finding.id}.json`,
      contents: Buffer.from(
        JSON.stringify({
          pageUrl: redactSecrets(result.url),
          observation: redactAndTruncate(result.observation, 500),
          steps: scenario.steps,
          consoleErrors: result.consoleErrors,
          network: result.network,
        }),
      ),
      contentType: 'application/json',
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      throw error;
    }
  }
}
