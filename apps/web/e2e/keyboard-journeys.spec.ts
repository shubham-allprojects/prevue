import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

async function expectAnnounced(page: Page, names: string[]): Promise<void> {
  const tree = await page.locator('body').ariaSnapshot();
  for (const name of names) {
    expect(tree).toContain(name);
  }
}

async function tabTo(page: Page, target: Locator, limit = 40): Promise<void> {
  for (let step = 0; step < limit; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      await expect(target).toBeFocused();
      return;
    }
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test.describe('keyboard journeys', () => {
  test('starts from the home page, opens a scan, and uses filters and a finding', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Scan an application' })).toBeVisible();
    await expectAnnounced(page, [
      'heading "Scan an application"',
      'textbox "Application URL"',
      'button "Standard Scan"',
      'button "AI Advanced Scan"',
      'link "Skip to content"',
    ]);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    const url = page.getByLabel('Application URL');
    await tabTo(page, url);
    await page.keyboard.type('https://shop.example.com');
    await expect(url).toHaveValue('https://shop.example.com');

    const aiScan = page.getByRole('button', { name: 'AI Advanced Scan' });
    await tabTo(page, aiScan);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Start AI Advanced Scan?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(aiScan).toBeFocused();

    const scanLink = page.getByRole('link', { name: /https:\/\/example.com\// });
    await tabTo(page, scanLink);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();

    const search = page.getByRole('textbox', { name: 'Search problems' });
    await tabTo(page, search);
    await page.keyboard.type('heading');
    await expect(page.getByText('Search: heading')).toBeVisible();
    await expect(page.getByRole('button', { name: /Missing page heading/ })).toBeVisible();

    const finding = page.getByRole('button', { name: /Missing page heading/ });
    await tabTo(page, finding);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Missing page heading' })).toBeVisible();
    await expectAnnounced(page, [
      'heading "Missing page heading"',
      'button "Close"',
      'button "Hide evidence"',
    ]);
    await expect(page.getByText('"ok": true')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Missing page heading' })).toHaveCount(0);
    await expect(finding).toBeFocused();
  });

  test('opens the export menu, recycle bin, and theme controls from the keyboard', async ({
    page,
  }) => {
    await page.goto('/scans/scan-1');
    await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();

    const exportButton = page.getByRole('button', { name: 'Export Fix Report' });
    await tabTo(page, exportButton);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Export as HTML' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(exportButton).toBeFocused();

    const recycleBin = page.getByRole('link', { name: 'Recycle Bin, 1 recycled scans' });
    await tabTo(page, recycleBin);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Recycle Bin' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
    await expectAnnounced(page, [
      'heading "Recycle Bin"',
      'Restore https://archived.example.com/, removed',
    ]);

    const dark = page.getByRole('radio', { name: 'Dark' });
    await tabTo(page, dark);
    await page.keyboard.press(' ');
    await expect(dark).toHaveAttribute('aria-checked', 'true');
  });
});
