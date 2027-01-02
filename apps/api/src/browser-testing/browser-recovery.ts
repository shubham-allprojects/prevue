import type { Locator, Page, Response } from 'playwright';
import { classifyRetryableFailure } from '../scans/scan-retry.js';

const MAX_NAVIGATION_ATTEMPTS = 2;
const MAX_SAFE_ACTION_ATTEMPTS = 2;

export type NavigationRecovery = {
  attempts: number;
  recovered: boolean;
  failure: string | null;
  response: Response | null;
};

export type ActionRecovery<T> = {
  attempts: number;
  recovered: boolean;
  failure: string | null;
  value: T;
};

export function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0] : 'Browser action failed.';
}

export function isDisconnectedFailure(error: unknown): boolean {
  return /target closed|browser has been closed|session closed|connection closed|browser disconnected|page closed|Target page, context or browser has been closed/i.test(
    failureMessage(error),
  );
}

export function isRecoverableBrowserFailure(error: unknown): boolean {
  const message = failureMessage(error);
  return (
    classifyRetryableFailure(error).retryable ||
    isDisconnectedFailure(error) ||
    /timeout|timed out|net::ERR_|NS_BINDING_ABORTED|Load request cancelled|detached|not attached|element is not stable|intercepts pointer/i.test(
      message,
    )
  );
}

export async function gotoWithRecovery(
  page: Page,
  url: string,
  timeoutMs: number,
): Promise<NavigationRecovery> {
  let lastMessage = 'Navigation failed.';
  let firstError: unknown;
  for (let attempt = 1; attempt <= MAX_NAVIGATION_ATTEMPTS; attempt += 1) {
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      return {
        attempts: attempt,
        recovered: attempt > 1,
        failure: attempt > 1 ? lastMessage : null,
        response,
      };
    } catch (error) {
      lastMessage = failureMessage(error);
      if (attempt === 1) {
        firstError = error;
      }
      if (!isRecoverableBrowserFailure(error) || attempt === MAX_NAVIGATION_ATTEMPTS) {
        // A retry can abort the still-pending first navigation. Keep the original timeout.
        if (
          attempt > 1 &&
          firstError !== undefined &&
          /timeout|timed out/i.test(failureMessage(firstError)) &&
          /err_aborted/i.test(lastMessage)
        ) {
          throw firstError;
        }
        throw error;
      }
      await stopPendingNavigation(page);
      await page.waitForTimeout(400).catch(() => undefined);
    }
  }
  throw new Error(lastMessage);
}

async function stopPendingNavigation(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      window.stop();
    })
    .catch(() => undefined);
}

// Retries only safe, repeatable actions. Destructive or state-changing work must pass retry: false.
export async function runSafeActionWithRecovery<T>(
  work: () => Promise<T>,
  options?: { retry?: boolean; wait?: () => Promise<void> },
): Promise<ActionRecovery<T>> {
  const allowRetry = options?.retry !== false;
  let lastMessage = 'Browser action failed.';
  const maxAttempts = allowRetry ? MAX_SAFE_ACTION_ATTEMPTS : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const value = await work();
      return {
        attempts: attempt,
        recovered: attempt > 1,
        failure: attempt > 1 ? lastMessage : null,
        value,
      };
    } catch (error) {
      lastMessage = failureMessage(error);
      if (!allowRetry || !isRecoverableBrowserFailure(error) || attempt === maxAttempts) {
        throw error;
      }
      if (options?.wait) {
        await options.wait();
      }
    }
  }
  throw new Error(lastMessage);
}

export async function fillWithRecovery(
  locator: Locator,
  value: string,
  timeoutMs: number,
): Promise<ActionRecovery<void>> {
  return runSafeActionWithRecovery(() => locator.fill(value, { timeout: timeoutMs }), {
    wait: async () => {
      await locator.page().waitForTimeout(300);
    },
  });
}
