import { expect, openCompletedScan, test } from './fixtures';

test.describe('finding details drawer, evidence and history navigation', () => {
  test('opens finding details with evidence and supports Back and Forward', async ({ page }) => {
    await openCompletedScan(page);
    await page.getByRole('button', { name: /Missing page heading/ }).click();
    await expect(page).toHaveURL(/finding=finding-high/);
    await expect(page.getByRole('heading', { name: 'Missing page heading' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What happened' })).toBeVisible();
    await expect(page.getByText('Evidence (1)')).toBeVisible();
    await expect(page.getByText('Network', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('"ok": true')).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/finding=finding-high/);
    await expect(page.getByRole('heading', { name: 'Missing page heading' })).toHaveCount(0);
    await expect(page.getByText('Missing page heading')).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/finding=finding-high/);
    await expect(page.getByRole('heading', { name: 'Missing page heading' })).toBeVisible();
  });
});
