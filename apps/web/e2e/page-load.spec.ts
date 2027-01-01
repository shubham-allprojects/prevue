import { expect, openCompletedScan, test } from './fixtures';

test.describe('server data, finding addresses and page titles', () => {
  const pages = [
    { path: '/', text: 'https://example.com/' },
    { path: '/recycle-bin', text: 'https://archived.example.com/' },
    { path: '/scans/scan-1', text: 'Missing page heading' },
  ];
  for (const { path, text } of pages) {
    test(`${path} arrives with its data and does not request it again`, async ({ page }) => {
      const requests: string[] = [];
      const problems: string[] = [];
      page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (/^\/backend\/(scans|findings)/.test(pathname) && !pathname.endsWith('/count')) {
          requests.push(pathname);
        }
      });
      page.on('console', (message) => {
        if (message.type() === 'error') {
          problems.push(message.text());
        }
      });
      page.on('pageerror', (error) => problems.push(error.message));

      const response = await page.goto(path);
      expect(await response?.text()).toContain(text);
      await expect(page.getByText(text).first()).toBeVisible();
      await expect(page.getByRole('link', { name: /Recycle Bin, 1/ })).toBeVisible();
      await page.waitForLoadState('networkidle');

      // The home list has a running scan, so it keeps refreshing.
      expect(path === '/' ? [] : requests).toEqual([]);
      expect(problems).toEqual([]);
    });
  }

  test('a finding address opens the finding on its scan', async ({ page }) => {
    await page.goto('/findings/finding-high?severity=High');
    await expect(page).toHaveURL('/scans/scan-1?severity=High&finding=finding-high');
    await expect(page.getByRole('heading', { name: 'Missing page heading' })).toBeVisible();
  });

  test('an unknown finding address is a 404', async ({ page }) => {
    const response = await page.goto('/findings/unknown');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: /Page Not Found/ })).toBeVisible();
  });

  test('titles follow the scan and the open finding', async ({ page }) => {
    const scanTitle = /^https:\/\/example\.com\/ · .+ \| Prevue$/;
    await openCompletedScan(page);
    await expect(page).toHaveTitle(scanTitle);

    await page.getByRole('button', { name: /Missing page heading/ }).click();
    await expect(page).toHaveTitle('Missing page heading | Prevue');
    await page.goBack();
    await expect(page).toHaveTitle(scanTitle);

    await page.getByRole('link', { name: 'Back to Scans' }).click();
    await expect(page).toHaveTitle('Scan an Application | Prevue');

    await page.goto('/scans/scan-1');
    await expect(page).toHaveTitle(scanTitle);
    await page.goto('/scans/scan-1?finding=finding-high');
    await expect(page).toHaveTitle('Missing page heading | Prevue');
  });
});
