import { expect, test } from './fixtures';

test.describe('scan selection and confirmation', () => {
  test('starts a Standard Scan after a valid URL is entered', async ({ page, api }) => {
    await page.goto('/');
    await page.getByLabel('Application URL').pressSequentially('https://shop.example.com');
    await expect(page.getByLabel('Application URL')).toHaveValue('https://shop.example.com');
    await page.getByRole('button', { name: 'Standard Scan' }).click();
    await expect(page).toHaveURL(/\/scans\/scan-created-/);
    expect(await api.createdScanMode()).toBe('standard');
    await expect(page.getByText('Waiting to start')).toBeVisible();
  });

  test('requires confirmation before starting an AI Advanced Scan', async ({ page, api }) => {
    await page.goto('/');
    await page.getByLabel('Application URL').pressSequentially('https://shop.example.com');
    await expect(page.getByLabel('Application URL')).toHaveValue('https://shop.example.com');
    await page.getByRole('button', { name: 'AI Advanced Scan' }).click();
    await expect(page.getByRole('heading', { name: 'Start AI Advanced Scan?' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { name: 'Start AI Advanced Scan?' })).toHaveCount(0);
    expect(await api.createdScanMode()).toBeNull();

    await page.getByRole('button', { name: 'AI Advanced Scan' }).click();
    await page.getByRole('button', { name: 'Start AI Advanced Scan' }).click();
    await expect(page).toHaveURL(/\/scans\/scan-created-/);
    expect(await api.createdScanMode()).toBe('ai_advanced');
    await expect(page.locator('header').getByText('AI', { exact: true })).toBeVisible();
  });
});
