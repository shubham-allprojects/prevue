import { expect, test } from './fixtures';

test.describe('pause, resume, cancel and Retry Scan', () => {
  test('pauses and resumes a running scan', async ({ page }) => {
    await page.goto('/scans/scan-2');
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByText('This scan is paused.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(page.getByText('This scan is paused.')).toHaveCount(0);
  });

  test('cancels a running scan after confirmation', async ({ page }) => {
    await page.goto('/scans/scan-2');
    await page.getByRole('button', { name: 'Cancel Scan' }).click();
    await expect(page.getByRole('heading', { name: 'Cancel this scan?' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep scanning' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

    await page.getByRole('button', { name: 'Cancel Scan' }).click();
    await page.getByRole('button', { name: 'Cancel Scan' }).last().click();
    await expect(page.getByRole('article').getByText('Cancelled')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export Fix Report' })).toBeVisible();
  });

  test('retries a failed scan', async ({ page }) => {
    await page.goto('/scans/scan-3');
    await expect(page.getByText('The scan could not finish.')).toBeVisible();
    await page.getByRole('button', { name: 'Retry Scan' }).click();
    await expect(page.getByText('Waiting to start')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  });
});
