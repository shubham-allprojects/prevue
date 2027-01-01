import { expect, openCompletedScan, test } from './fixtures';

test.describe('findings search, debounce, filters and Clear All', () => {
  test('debounces search, filters by severity, and clears all filters', async ({ page }) => {
    await openCompletedScan(page);
    await expect(page.getByText('Missing page heading')).toBeVisible();
    await expect(page.getByText('Showing 3 of 3 problems')).toBeVisible();

    const search = page.getByPlaceholder('Search problems...');
    await search.fill('heading');
    await expect(page).not.toHaveURL(/q=heading/, { timeout: 150 });
    await expect(page).toHaveURL(/q=heading/);
    await expect(page.getByText('Search: heading')).toBeVisible();
    await expect(page.getByText('Missing page heading')).toBeVisible();
    await expect(page.getByText('Low colour contrast')).toHaveCount(0);

    await page.getByRole('combobox', { name: 'Filter by severity' }).click();
    await page.getByRole('option', { name: 'High' }).click();
    await expect(page).toHaveURL(/severity=High/);
    await expect(page.getByText('Severity: High')).toBeVisible();

    await page.getByRole('button', { name: 'Clear All' }).first().click();
    await expect(page).not.toHaveURL(/q=heading/);
    await expect(page).not.toHaveURL(/severity=High/);
    await expect(page.getByText('Low colour contrast')).toBeVisible();
    await expect(page.getByPlaceholder('Search problems...')).toHaveValue('');
  });
});
