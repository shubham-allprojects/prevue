export function formatRemainingMmSs(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function remainingTimeLabel(seconds: number | null): string {
  if (seconds === null || seconds <= 0) {
    return 'Remaining time unavailable for this scan.';
  }
  return `Estimated time remaining: ${formatRemainingMmSs(seconds)}`;
}

export function showsRemainingTime(status: string): boolean {
  return status === 'queued' || status === 'running' || status === 'paused';
}
