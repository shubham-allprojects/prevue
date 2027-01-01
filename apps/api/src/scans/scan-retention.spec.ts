import {
  compareScansByHistoryDesc,
  readRetentionConfig,
  recyclePurgeAfter,
  scanHistoryAt,
  selectScansToRecycle,
  type RetentionScan,
} from './scan-retention.js';

function scan(
  id: string,
  status: string,
  createdAt: string,
  deletedAt: string | null = null,
  restoredAt: string | null = null,
): RetentionScan {
  return {
    id,
    status,
    createdAt: new Date(createdAt),
    restoredAt: restoredAt === null ? null : new Date(restoredAt),
    deletedAt: deletedAt === null ? null : new Date(deletedAt),
  };
}

describe('scan retention policy', () => {
  it('keeps the latest scans and ignores already recycled records', () => {
    const scans = [
      scan('old', 'completed', '2026-01-01T00:00:00.000Z'),
      scan('mid', 'failed', '2026-01-02T00:00:00.000Z'),
      scan('new', 'cancelled', '2026-01-03T00:00:00.000Z'),
      scan('binned', 'completed', '2025-01-01T00:00:00.000Z', '2026-01-04T00:00:00.000Z'),
    ];

    expect(selectScansToRecycle(scans, 2)).toEqual(['old']);
  });

  it('never selects queued, running, or paused scans', () => {
    const scans = [
      scan('queued', 'queued', '2026-01-01T00:00:00.000Z'),
      scan('running', 'running', '2026-01-02T00:00:00.000Z'),
      scan('paused', 'paused', '2026-01-03T00:00:00.000Z'),
      scan('done', 'completed', '2026-01-04T00:00:00.000Z'),
    ];

    expect(selectScansToRecycle(scans, 1)).toEqual(['done']);
  });

  it('promotes a restored scan without treating it as the oldest overflow candidate', () => {
    const scans = [
      scan('restored', 'completed', '2025-01-01T00:00:00.000Z', null, '2026-01-05T00:00:00.000Z'),
      scan('old', 'completed', '2026-01-01T00:00:00.000Z'),
      scan('new', 'failed', '2026-01-02T00:00:00.000Z'),
    ];

    expect(selectScansToRecycle(scans, 2)).toEqual(['old']);
    expect([...scans].sort(compareScansByHistoryDesc).map((item) => item.id)).toEqual([
      'restored',
      'new',
      'old',
    ]);
    expect(scanHistoryAt(scans[0]!).toISOString()).toBe('2026-01-05T00:00:00.000Z');
  });

  it('does not recycle anything when history is within the limit', () => {
    expect(
      selectScansToRecycle(
        [scan('a', 'completed', '2026-01-01T00:00:00.000Z')],
        30,
      ),
    ).toEqual([]);
  });

  it('keeps recycle-bin records for the configured number of days', () => {
    const now = new Date('2026-12-31T00:00:00.000Z');
    expect(recyclePurgeAfter(now, 7).toISOString()).toBe('2027-01-07T00:00:00.000Z');
  });

  it('reads retention defaults and ignores invalid configuration', () => {
    expect(readRetentionConfig({})).toEqual({
      retainLimit: 30,
      recycleBinDays: 7,
      cleanupIntervalMs: 60 * 60 * 1000,
    });
    expect(
      readRetentionConfig({
        SCAN_RETENTION_LIMIT: '12',
        SCAN_RECYCLE_BIN_DAYS: '3',
        SCAN_CLEANUP_INTERVAL_MS: '5000',
      }),
    ).toEqual({
      retainLimit: 12,
      recycleBinDays: 3,
      cleanupIntervalMs: 5000,
    });
    expect(
      readRetentionConfig({
        SCAN_RETENTION_LIMIT: '0',
        SCAN_RECYCLE_BIN_DAYS: '-2',
        SCAN_CLEANUP_INTERVAL_MS: 'nope',
      }),
    ).toEqual({
      retainLimit: 30,
      recycleBinDays: 7,
      cleanupIntervalMs: 60 * 60 * 1000,
    });
  });
});
