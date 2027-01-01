import { expect, test } from 'vitest';
import { apiGet, apiSend } from '@/lib/api';
import { isFinding, isPaginatedScans, isRecycleBinPage, isScanSummary } from '@/lib/api-guards';
import { mockApi, recycledScan } from '@/lib/test-utils';

const INVALID = 'The API returned an invalid response. Try again.';
const scan = recycledScan('scan-1');
const finding = { id: 'f-1', scanId: 'scan-1', title: 'T', severity: 'high', module: 'browser' };

test('returns a response that has the expected fields', async () => {
  mockApi(() => ({ body: scan }));
  await expect(apiGet('/scans/scan-1', isScanSummary)).resolves.toEqual(scan);
});

test.each([
  ['null', null],
  ['an array', []],
  ['a missing status', { ...scan, status: undefined }],
  ['progress as text', { ...scan, progressPercent: '100' }],
  ['AI usage without its counts', { ...scan, aiUsage: {} }],
  ['text that is not JSON', '<html></html>'],
])('rejects %s', async (_name, body) => {
  mockApi(() => ({ body }));
  await expect(apiGet('/scans/scan-1', isScanSummary)).rejects.toThrow(INVALID);
});

test('checks the response to a change as well', async () => {
  mockApi(() => ({ status: 201, body: { ok: true } }));
  await expect(apiSend('/scans', 'POST', isScanSummary, {})).rejects.toThrow(INVALID);
});

test('keeps the message and status of a failed request', async () => {
  mockApi(() => ({ status: 404, body: { message: 'Scan was not found.' } }));
  await expect(apiGet('/scans/x', isScanSummary)).rejects.toMatchObject({
    message: 'Scan was not found.',
    status: 404,
  });
});

test('checks every item in a list', () => {
  const page = { items: [scan], page: 1, limit: 10, total: 1 };
  expect(isPaginatedScans({ ...page, hasActiveScan: false })).toBe(true);
  expect(isPaginatedScans({ ...page, items: [scan, {}], hasActiveScan: false })).toBe(false);
  expect(isRecycleBinPage({ ...page, version: 'v1' })).toBe(true);
  expect(isRecycleBinPage(page)).toBe(false);
});

test('accepts a finding from a list, which has no description or evidence', () => {
  expect(isFinding(finding)).toBe(true);
  expect(isFinding({ ...finding, evidence: [{ id: 'e-1' }] })).toBe(false);
  expect(isFinding({ ...finding, reproductionSteps: 'Open the page.' })).toBe(false);
});
