export const ACTIVE_SCAN_STATUSES = ['queued', 'running', 'paused'] as const;
export const TERMINAL_SCAN_STATUSES = ['completed', 'failed', 'cancelled'] as const;

export function isActiveScanStatus(status: string): boolean {
  return (ACTIVE_SCAN_STATUSES as readonly string[]).includes(status);
}

export function isTerminalScanStatus(status: string): boolean {
  return (TERMINAL_SCAN_STATUSES as readonly string[]).includes(status);
}

export function nextProgressPercent(current: number, proposed: number): number {
  const safeCurrent = Number.isFinite(current) ? current : 0;
  const safeProposed = Number.isFinite(proposed) ? proposed : safeCurrent;
  return Math.max(safeCurrent, Math.min(99, Math.max(0, Math.round(safeProposed))));
}

export function scanTimedOut(startedAt: number, timeoutMs: number, pausedMs: number): boolean {
  return Date.now() - startedAt - pausedMs >= timeoutMs;
}

export function stageProgress(
  start: number,
  end: number,
  completed: number,
  total: number,
): number {
  const ratio = completed / Math.max(total, 1);
  return start + Math.round(ratio * (end - start));
}
