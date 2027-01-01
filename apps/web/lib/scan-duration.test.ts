import { expect, test } from 'vitest';
import {
  completedScanDurationLabel,
  formatScanDuration,
  scanDurationSeconds,
} from '@/lib/scan-duration';

test('formats completed scan duration in hours, minutes and seconds', () => {
  expect(formatScanDuration(12)).toBe('12s');
  expect(formatScanDuration(60)).toBe('1m');
  expect(formatScanDuration(243)).toBe('4m 3s');
  expect(formatScanDuration(3600)).toBe('1h');
  expect(formatScanDuration(3900)).toBe('1h 5m');
});

test('returns duration only for a completed scan with usable timestamps', () => {
  expect(
    completedScanDurationLabel({
      status: 'completed',
      startedAt: '2027-01-01T23:28:42.819Z',
      finishedAt: '2027-01-01T23:32:45.586Z',
    }),
  ).toBe('4m 3s');
  expect(
    completedScanDurationLabel({
      status: 'running',
      startedAt: '2027-01-01T23:28:42.819Z',
      finishedAt: null,
    }),
  ).toBeNull();
  expect(
    completedScanDurationLabel({
      status: 'failed',
      startedAt: '2027-01-01T23:28:42.819Z',
      finishedAt: '2027-01-01T23:32:45.586Z',
    }),
  ).toBeNull();
  expect(scanDurationSeconds(null, '2027-01-01T23:32:45.586Z')).toBeNull();
});
