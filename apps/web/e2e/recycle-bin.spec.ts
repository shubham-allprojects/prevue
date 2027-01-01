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
    await expect(page.getByText('Scan restored', { exact: true })).toBeVisible();
    await expect(page.getByText('Recycle Bin is empty')).toBeVisible();
    await page.getByRole('link', { name: 'Back to Scans' }).click();
    await expect(page.getByRole('link', { name: 'Recycle Bin', exact: true })).toBeVisible();
    await expect(
      page.getByRole('link', { name: /https:\/\/archived.example.com\// }),
    ).toBeVisible();
  });

  test('pages through the list and keeps the count and pages correct after a restore', async ({
    page,
    api,
  }) => {
    await api.configure({ recycledCount: 11 });
    await page.goto('/recycle-bin');
    const rows = page.getByRole('button', { name: 'Restore' });
    await expect(page.getByText('Showing 1-10 of 11 recycled scans')).toBeVisible();
    await expect(rows).toHaveCount(10);
    // Dates start as placeholders and then expand the rows, which moves the pager.
    await expect(page.getByText(/Removed /).first()).toBeVisible();

    const nextPage = page.getByRole('button', { name: 'Next page' });
    await nextPage.scrollIntoViewIfNeeded();
    await nextPage.click();
    await expect(page).toHaveURL('/recycle-bin?page=2');
    await expect(page.getByText('Showing 11-11 of 11 recycled scans')).toBeVisible();
    await expect(rows).toHaveCount(1);

    await rows.click();
    await expect(page).toHaveURL('/recycle-bin');
    await expect(page.getByText('10 recycled scans', { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(10);
    await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Recycle Bin, 10 recycled scans' })).toBeVisible();
  });
});
