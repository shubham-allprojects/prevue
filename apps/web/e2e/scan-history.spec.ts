import { expect, test } from './fixtures';

test.describe('scan history, pagination and navigation', () => {
  test('lists previous scans and opens scan details', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Previous scans' })).toBeVisible();
    await expect(page.getByText('Showing 1-10 of 11 scans')).toBeVisible();
    await page.getByRole('link', { name: /https:\/\/example.com\// }).click();
    await expect(page).toHaveURL(/\/scans\/scan-1/);
    await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();
    await page.getByRole('link', { name: 'Back to Scans' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'Scan an application' })).toBeVisible();
  });

  test('paginates scan history and keeps the page in the URL', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page).toHaveURL('/?page=2');
    await expect(page.getByText('Showing 11-11 of 11 scans')).toBeVisible();
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await page.getByRole('button', { name: 'Previous page' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByText('Showing 1-10 of 11 scans')).toBeVisible();
  });
});
