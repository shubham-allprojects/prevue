import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// Pixel snapshots are compared on Chromium only. Other engines draw the same layout differently.
test.skip(({ browserName }) => browserName !== 'chromium', 'Visual snapshots run on Chromium.');

test.use({ colorScheme: 'light' });

async function settle(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const running = document.getAnimations().filter((animation) => {
      return animation.effect?.getComputedTiming().iterations !== Infinity;
    });
    await Promise.allSettled(running.map((animation) => animation.finished));
  });
}

test.describe('visual layout', () => {
  test('home page keeps the caption, recycle badge and history layout', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByText('Scan an application', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Recycle Bin, 1 recycled scans' })).toBeVisible();
    await expect(page.getByText('Showing 1-10 of 11 scans')).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot('home-desktop.png', {
      animations: 'disabled',
      caret: 'hide',
      fullPage: true,
    });
  });

  test('home page stays usable on a phone viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Recycle Bin, 1 recycled scans' })).toBeVisible();
    await expect(page.getByText('Showing 1-10 of 11 scans')).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot('home-mobile.png', {
      animations: 'disabled',
      caret: 'hide',
    });
  });

  test('AI scan confirmation fits the desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.getByLabel('Application URL').pressSequentially('https://shop.example.com');
    await expect(page.getByLabel('Application URL')).toHaveValue('https://shop.example.com');
    await page.getByRole('button', { name: 'AI Advanced Scan' }).click();
    await expect(page.getByRole('heading', { name: 'Start AI Advanced Scan?' })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot('ai-confirm-desktop.png', {
      animations: 'disabled',
      caret: 'hide',
    });
  });

  test('AI scan confirmation fits a phone viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByLabel('Application URL').pressSequentially('https://shop.example.com');
    await expect(page.getByLabel('Application URL')).toHaveValue('https://shop.example.com');
    await page.getByRole('button', { name: 'AI Advanced Scan' }).click();
    await expect(page.getByRole('heading', { name: 'Start AI Advanced Scan?' })).toBeVisible();
    await settle(page);
    await expect(page.getByRole('alertdialog')).toHaveScreenshot('ai-confirm-mobile.png', {
      animations: 'disabled',
      caret: 'hide',
    });
  });

  test('cancel confirmation keeps the shared dialog layout', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/scans/scan-2');
    await page.getByRole('button', { name: 'Cancel Scan' }).click();
    await expect(page.getByRole('heading', { name: 'Cancel this scan?' })).toBeVisible();
    await expect(page.getByText('Remaining time unavailable for this scan.')).toBeVisible({
      timeout: 15_000,
    });
    await settle(page);
    await expect(page).toHaveScreenshot('cancel-confirm-desktop.png', {
      animations: 'disabled',
      caret: 'hide',
    });
  });

  test('recycle bin pagination keeps the small button text readable', async ({ page, api }) => {
    await api.configure({ recycledCount: 11 });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/recycle-bin');
    await expect(page.getByText('Showing 1-10 of 11 recycled scans')).toBeVisible();
    await expect(page.getByText(/Removed /).first()).toBeVisible();
    await settle(page);
    await expect(page.getByRole('button', { name: 'Next page' })).toBeVisible();
    await expect(page).toHaveScreenshot('recycle-bin-desktop.png', {
      animations: 'disabled',
      caret: 'hide',
      fullPage: true,
      // Date lines change with the current time. The line is full width so the mask stays the same size.
      mask: [page.locator('article li div.min-w-0')],
    });
  });
});
