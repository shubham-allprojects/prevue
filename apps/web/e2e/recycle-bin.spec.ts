import { expect, test } from './fixtures';

test.describe('recycle bin, badge count and restore', () => {
  test('shows the recycle bin badge, restores a scan, and updates the count', async ({ page }) => {
    await page.goto('/');
    const recycleBin = page.getByRole('link', { name: 'Recycle Bin, 1 recycled scans' });
    await expect(recycleBin).toBeVisible();
    await recycleBin.click();
    await expect(page).toHaveURL('/recycle-bin');
    await expect(page.getByRole('heading', { name: 'Recycle Bin' })).toBeVisible();
    await expect(page.getByText('https://archived.example.com/')).toBeVisible();

    await page.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText('Recycle Bin is empty')).toBeVisible();
    await page.getByRole('link', { name: 'Back to Scans' }).click();
    await expect(page.getByRole('link', { name: 'Recycle Bin', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /https:\/\/archived.example.com\// })).toBeVisible();
  });
});
