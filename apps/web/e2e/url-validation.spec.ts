import { expect, test } from './fixtures';

test.describe('scan URL errors', () => {
  for (const value of ['', 'not a url', 'ftp://example.com']) {
    test(`does not start a scan for "${value}"`, async ({ page, api }) => {
      await page.goto('/');
      const input = page.getByLabel('Application URL');
      const error = page.locator('#scan-url-error');
      if (value) {
        await input.pressSequentially(value);
      }

      for (const name of ['Standard Scan', 'AI Advanced Scan']) {
        await page.getByRole('button', { name }).click();
        await expect(error).toBeVisible();
        await expect(input).toHaveAttribute('aria-invalid', 'true');
      }

      await expect(page).toHaveURL('/');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await api.createdScanMode()).toBeNull();

      await input.pressSequentially('https://example.com');
      await expect(error).toHaveCount(0);
    });
  }
});
