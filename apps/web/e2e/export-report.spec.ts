import { expect, openCompletedScan, test } from './fixtures';

test.describe('export report menu', () => {
  for (const format of ['HTML', 'PDF', 'JSON']) {
    test(`downloads the ${format} report`, async ({ page }) => {
      await openCompletedScan(page);
      await page.getByRole('button', { name: 'Export Fix Report' }).click();
      await expect(page.getByRole('menuitem')).toHaveText([
        'Export as HTML',
        'Export as PDF',
        'Export as JSON',
      ]);

      const download = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: `Export as ${format}` }).click();
      expect((await download).suggestedFilename()).toBe(
        `prevue-fix-report.${format.toLowerCase()}`,
      );
      await expect(page.getByRole('menu')).toHaveCount(0);
    });
  }

  test('works with the keyboard on the first and later uses', async ({ page }) => {
    await openCompletedScan(page);
    const button = page.getByRole('button', { name: 'Export Fix Report' });
    await button.focus();
    for (let use = 0; use < 2; use += 1) {
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Export as HTML' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitem', { name: 'Export as PDF' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(button).toBeFocused();
    }
  });
});
