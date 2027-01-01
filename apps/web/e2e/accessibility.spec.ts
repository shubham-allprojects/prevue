import axe from 'axe-core';
import type { Page } from '@playwright/test';
import { expect, openCompletedScan, test } from './fixtures';

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAccessibilityProblems(page: Page): Promise<void> {
  // Colours are only final when opening animations have finished.
  await page.evaluate(async () => {
    const running = document.getAnimations().filter((animation) => {
      return animation.effect?.getComputedTiming().iterations !== Infinity;
    });
    await Promise.allSettled(running.map((animation) => animation.finished));
  });
  await page.evaluate(axe.source);
  const problems = await page.evaluate(async (tags) => {
    const { axe: runner } = window as unknown as { axe: typeof axe };
    // Base UI's focus guards pass focus on as soon as they receive it, so they are not a problem.
    const { violations } = await runner.run(
      { exclude: '[data-base-ui-focus-guard]' },
      { runOnly: { type: 'tag', values: tags } },
    );
    return violations.map(({ id, help, nodes }) => ({
      id,
      help,
      elements: nodes.map((node) => `${node.target.join(' ')}: ${node.failureSummary ?? ''}`),
    }));
  }, WCAG_AA);
  expect(problems).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`accessibility, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test('home page and URL error', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('link', { name: /https:\/\/example.com\// })).toBeVisible();
      await expectNoAccessibilityProblems(page);
      await page.getByRole('button', { name: 'Standard Scan' }).click();
      await expect(page.locator('#scan-url-error')).toBeVisible();
      await expectNoAccessibilityProblems(page);
    });

    test('scan page, active filters and export menu', async ({ page }) => {
      await page.goto('/scans/scan-1?q=heading&severity=High');
      const removeFilter = page.getByRole('button', { name: /^Remove severity filter/ });
      await expect(removeFilter).toBeVisible();
      await expect(page.getByRole('combobox')).toBeVisible();
      await expectNoAccessibilityProblems(page);
      const box = await removeFilter.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(24);
      expect(box?.height).toBeGreaterThanOrEqual(24);

      await page.getByRole('button', { name: 'Export Fix Report' }).click();
      await expect(page.getByRole('menu')).toBeVisible();
      await expectNoAccessibilityProblems(page);
    });

    test('finding panel', async ({ page }) => {
      await openCompletedScan(page);
      await page.getByRole('button', { name: /Missing page heading/ }).click();
      await expect(page.getByText('"ok": true')).toBeVisible();
      await expectNoAccessibilityProblems(page);
    });

    test('AI scan confirmation', async ({ page }) => {
      await page.goto('/');
      await page.getByLabel('Application URL').pressSequentially('https://shop.example.com');
      await expect(page.getByLabel('Application URL')).toHaveValue('https://shop.example.com');
      await page.getByRole('button', { name: 'AI Advanced Scan' }).click();
      await expect(page.getByRole('heading', { name: 'Start AI Advanced Scan?' })).toBeVisible();
      await expectNoAccessibilityProblems(page);
    });

    test('Recycle Bin with pages', async ({ page, api }) => {
      await api.configure({ recycledCount: 11 });
      await page.goto('/recycle-bin');
      await expect(page.getByText('Showing 1-10 of 11 recycled scans')).toBeVisible();
      await expectNoAccessibilityProblems(page);
    });

    test('page not found', async ({ page }) => {
      await page.goto('/missing-page');
      await expect(page.getByRole('heading', { name: /Page Not Found/ })).toBeVisible();
      await expectNoAccessibilityProblems(page);
    });
  });
}
