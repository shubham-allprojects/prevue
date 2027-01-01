import { expect, openCompletedScan, test } from './fixtures';

const EXPECTED = {
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

for (const path of ['/', '/recycle-bin', '/scans/scan-2', '/findings/x', '/missing-page']) {
  test(`sends each security header once on ${path}`, async ({ request }) => {
    const response = await request.get(path);
    const values = (name: string) =>
      response
        .headersArray()
        .filter((header) => header.name.toLowerCase() === name)
        .map((header) => header.value);

    for (const [name, value] of Object.entries(EXPECTED)) {
      expect(values(name)).toEqual([value]);
    }
    expect(values('permissions-policy')).toEqual([expect.stringContaining('camera=()')]);
    const policies = values('content-security-policy');
    expect(policies).toHaveLength(1);
    expect(policies[0]).toContain("default-src 'self'");
    expect(policies[0]).toMatch(/script-src 'self' 'nonce-[^']+'/);
    expect(policies[0]).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(policies[0]).toContain("object-src 'none'");
    expect(policies[0]).toContain("frame-ancestors 'none'");
  });
}

test('the content security policy blocks nothing the app uses', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|permissions-policy/i.test(message.text())) {
      problems.push(message.text());
    }
  });
  page.on('pageerror', (error) => problems.push(error.message));

  await openCompletedScan(page);
  await page.goto('/recycle-bin');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await page.goto('/missing-page');
  await expect(page.getByRole('heading').first()).toBeVisible();

  // The theme script is inline, so this fails if inline scripts are blocked.
  await expect(page.locator('html')).toHaveAttribute('data-theme', /light|dark|system/);
  expect(problems).toEqual([]);
});
