export const TERMINAL_RETENTION_STATUSES = ['completed', 'failed', 'cancelled'] as const;
export const ACTIVE_RETENTION_STATUSES = ['queued', 'running', 'paused'] as const;

export type RetentionScan = {
  id: string;
  status: string;
  createdAt: Date;
  restoredAt?: Date | null;
  deletedAt: Date | null;
};

export function scanHistoryAt(scan: { createdAt: Date; restoredAt?: Date | null }): Date {
  return scan.restoredAt ?? scan.createdAt;
}

export function compareScansByHistoryDesc(
  left: { id: string; createdAt: Date; restoredAt?: Date | null },
  right: { id: string; createdAt: Date; restoredAt?: Date | null },
): number {
  const historyDelta = scanHistoryAt(right).getTime() - scanHistoryAt(left).getTime();
  if (historyDelta !== 0) {
    return historyDelta;
  }
  const createdDelta = right.createdAt.getTime() - left.createdAt.getTime();
  if (createdDelta !== 0) {
    return createdDelta;
  }
  return right.id.localeCompare(left.id);
}

export type RetentionConfig = {
  retainLimit: number;
  recycleBinDays: number;
  cleanupIntervalMs: number;
};

export function readRetentionConfig(
  env: NodeJS.ProcessEnv = process.env,
): RetentionConfig {
  return {
    retainLimit: readPositiveInt(env.SCAN_RETENTION_LIMIT, 30),
    recycleBinDays: readPositiveInt(env.SCAN_RECYCLE_BIN_DAYS, 7),
    cleanupIntervalMs: readPositiveInt(env.SCAN_CLEANUP_INTERVAL_MS, 60 * 60 * 1000),
  };
}

export function isTerminalRetentionStatus(status: string): boolean {
  return (TERMINAL_RETENTION_STATUSES as readonly string[]).includes(status);
}

export function isActiveRetentionStatus(status: string): boolean {
  return (ACTIVE_RETENTION_STATUSES as readonly string[]).includes(status);
}

export function selectScansToRecycle(scans: RetentionScan[], retainLimit: number): string[] {
  const visible = scans.filter((scan) => scan.deletedAt === null);
  const overflow = visible.length - retainLimit;
  if (overflow <= 0) {
    return [];
  }

  return visible
    .filter((scan) => isTerminalRetentionStatus(scan.status))
    .sort((left, right) => scanHistoryAt(left).getTime() - scanHistoryAt(right).getTime())
    .slice(0, overflow)
    .map((scan) => scan.id);
}

export function recyclePurgeAfter(now: Date, recycleBinDays: number): Date {
  return new Date(now.getTime() + recycleBinDays * 24 * 60 * 60 * 1000);
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}
