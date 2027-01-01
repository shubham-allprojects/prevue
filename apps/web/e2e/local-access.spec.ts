import { expect, test } from '@playwright/test';
import { request as httpRequest } from 'node:http';

const PORT = 3110;

// Sends raw headers, which a browser would not let a page choose.
function send(path: string, headers: Record<string, string>, method = 'GET'): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: 'localhost',
        port: PORT,
        path,
        method,
        headers: { host: `localhost:${PORT}`, ...headers },
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

for (const path of ['/', '/backend/scans']) {
  test(`only answers local requests on ${path}`, async () => {
    expect(await send(path, {})).toBe(200);
    expect(await send(path, { origin: `http://localhost:${PORT}` })).toBe(200);

    expect(await send(path, { host: `attacker.example:${PORT}` })).toBe(403);
    expect(await send(path, { origin: 'https://attacker.example' })).toBe(403);
    expect(await send(path, { origin: 'null' })).toBe(403);
    expect(await send(path, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).toBe(
      403,
    );
  });
}

test('serves the logo through the image optimizer', async ({ request }) => {
  const page = await request.get('/');
  const source = /\/_next\/image\?[^"\s]+/.exec(await page.text())?.[0]?.replaceAll('&amp;', '&');
  expect(source).toBeTruthy();
  const image = await request.get(source ?? '');
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toMatch(/^image\//);
});

test('refuses a cross-site post through the API proxy', async () => {
  expect(
    await send('/backend/scans/scan-2/cancel', { origin: 'https://attacker.example' }, 'POST'),
  ).toBe(403);
});
