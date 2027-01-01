import { renderHook, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { Finding } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { recycledScan } from '@/lib/test-utils';
import { scanPageTitle, useScanPageTitle } from '@/lib/use-scan-page-title';

const scan = recycledScan('shop');
const finding = { title: 'Missing page heading' } as Finding;

test('names the scanned address and date', () => {
  expect(scanPageTitle({ scan, finding: undefined, findingOpen: false })).toBe(
    `https://shop.example.com/ · ${formatDateTime(scan.startedAt)} | Prevue`,
  );
});

test('names the open finding', () => {
  expect(scanPageTitle({ scan, finding, findingOpen: true })).toBe('Missing page heading | Prevue');
});

test('uses the general title until the data is available', () => {
  expect(scanPageTitle({ scan: undefined, finding: undefined, findingOpen: false })).toBe(
    'Scan Details | Prevue',
  );
  expect(scanPageTitle({ scan, finding: undefined, findingOpen: true })).toBe(
    'Finding Details | Prevue',
  );
});

test('replaces the general title when it arrives late, but not the title of another page', async () => {
  const { unmount } = renderHook(() => useScanPageTitle({ scan, finding, findingOpen: true }));
  expect(document.title).toBe('Missing page heading | Prevue');

  document.title = 'Scan Details | Prevue';
  await waitFor(() => expect(document.title).toBe('Missing page heading | Prevue'));

  document.title = 'Recycle Bin | Prevue';
  await Promise.resolve();
  expect(document.title).toBe('Recycle Bin | Prevue');
  unmount();
});
