export function scanDurationSeconds(
  startedAt: string | null | undefined,
  finishedAt: string | null | undefined,
  createdAt?: string | null,
): number | null {
  const startValue = startedAt ?? createdAt ?? null;
  if (!startValue || !finishedAt) {
    return null;
  }

  const start = Date.parse(startValue);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }

  return Math.round((end - start) / 1000);
}

export function formatScanDuration(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  return `${seconds}s`;
}

export function completedScanDurationLabel(scan: {
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt?: string | null;
}): string | null {
  if (scan.status !== 'completed') {
    return null;
  }

  const seconds = scanDurationSeconds(scan.startedAt, scan.finishedAt, scan.createdAt);
  if (seconds === null) {
    return null;
  }

  return formatScanDuration(seconds);
}
