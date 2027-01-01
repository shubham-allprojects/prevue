import { expect, test } from './fixtures';

test.describe('skeletons, cached navigation and error retry', () => {
  test('shows page-specific skeletons while scan history is loading', async ({ page, api }) => {
    await api.configure({ delayMs: 800 });
    // The page finishes loading only when its data has arrived, so this looks before then.
    await page.goto('/', { waitUntil: 'commit' });
    await expect(
      page.getByText('Loading previous scans').filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /https:\/\/example.com\// })).toBeVisible();
  });

  test('shows a scan-detail skeleton while scan status is loading', async ({ page, api }) => {
    await api.configure({ delayMs: 800 });
    await page.goto('/scans/scan-1', { waitUntil: 'commit' });
    await expect(page.getByText('Loading scan').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();
  });

  test('reuses cached scan history when navigating back', async ({ page, api }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: /https:\/\/example.com\// })).toBeVisible();
    await page.getByRole('link', { name: /https:\/\/example.com\// }).click();
    await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();
    await api.configure({ delayMs: 1500 });
    await page.getByRole('link', { name: 'Back to Scans' }).click();
    await expect(page.getByRole('link', { name: /https:\/\/example.com\// })).toBeVisible({
      timeout: 1000,
    });
  });

  test('retries a failed previous-scans request', async ({ page, api }) => {
    await api.configure({ failScansList: true });
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Unable to load previous scans' }),
    ).toBeVisible();
    await api.configure({ failScansList: false });
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('link', { name: /https:\/\/example.com\// })).toBeVisible();
  });

  test('retries a failed scan-detail request', async ({ page, api }) => {
    await api.configure({ failScanStatus: true });
    await page.goto('/scans/scan-1');
    await expect(page.getByRole('heading', { name: 'Unable to load scan' })).toBeVisible();
    await api.configure({ failScanStatus: false });
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();
  });

  test('retries a failed problems request', async ({ page, api }) => {
    await api.configure({ failFindings: true });
    await page.goto('/scans/scan-1');
    await expect(page.getByRole('heading', { name: 'Unable to load problems' })).toBeVisible();
    await api.configure({ failFindings: false });
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Missing page heading')).toBeVisible();
  });

  test('retries a failed recycle-bin request', async ({ page, api }) => {
    await api.configure({ failRecycleBin: true });
    await page.goto('/recycle-bin');
    await expect(page.getByRole('heading', { name: 'Unable to load recycle bin' })).toBeVisible();
    await api.configure({ failRecycleBin: false });
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('https://archived.example.com/')).toBeVisible();
  });
});
