import { expect, openCompletedScan, test } from './fixtures';

test.describe('responsive navigation and keyboard shortcuts', () => {
  test('keeps primary navigation usable on a mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Prevue Scan an application' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Standard Scan' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'AI Advanced Scan' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Recycle Bin, 1 recycled scans' })).toBeVisible();
    await page.getByRole('link', { name: 'Recycle Bin, 1 recycled scans' }).click();
    await expect(page.getByRole('heading', { name: 'Recycle Bin' })).toBeVisible();
    await page.getByRole('link', { name: 'Prevue Scan an application' }).click();
    await expect(page.getByRole('heading', { name: 'Scan an application' })).toBeVisible();
  });

  test('focuses findings search with slash and Control+K', async ({ page }) => {
    await openCompletedScan(page);
    const search = page.getByPlaceholder('Search problems...');
    await page.locator('body').click();
    await page.keyboard.press('/');
    await expect(search).toBeFocused();

    await page.getByRole('heading', { name: 'Problems found' }).click();
    await page.keyboard.press('Control+k');
    await expect(search).toBeFocused();
  });
});
