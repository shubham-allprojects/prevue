export type RemainingTimeDisplay =
  | { mode: 'unavailable' }
  | { mode: 'countdown'; seconds: number }
  | { mode: 'extra'; seconds: number };

export function formatRemainingMmSs(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function remainingTimeLabel(display: RemainingTimeDisplay | number | null): string {
  const view =
    typeof display === 'number' || display === null ? displayFromSeconds(display) : display;
  if (view.mode === 'extra') {
    return `Extra time: ${formatRemainingMmSs(view.seconds)}`;
  }
  if (view.mode !== 'countdown' || view.seconds <= 0) {
    return 'Remaining time unavailable for this scan.';
  }
  return `Estimated time remaining: ${formatRemainingMmSs(view.seconds)}`;
}

export function showsRemainingTime(status: string): boolean {
  return status === 'queued' || status === 'running' || status === 'paused';
}

// Give the first estimate a short window to arrive before treating it as unavailable.
export const REMAINING_TIME_WAIT_MS = 10_000;

export function showsCalculatingRemainingTime(
  display: RemainingTimeDisplay,
  status: string,
  waitExpired: boolean,
): boolean {
  if (display.mode !== 'unavailable') {
    return false;
  }
  return status === 'queued' || !waitExpired;
}

export function displayFromSeconds(seconds: number | null): RemainingTimeDisplay {
  if (seconds === null || seconds <= 0) {
    return { mode: 'unavailable' };
  }
  return { mode: 'countdown', seconds };
}

// Keep the visible countdown from jumping upward when a later estimate is larger.
export function syncRemainingDisplay(
  current: RemainingTimeDisplay,
  apiSeconds: number | null,
): RemainingTimeDisplay {
  if (current.mode === 'extra') {
    return current;
  }
  if (apiSeconds === null || apiSeconds <= 0) {
    return current.mode === 'countdown' ? current : { mode: 'unavailable' };
  }
  if (current.mode !== 'countdown') {
    return { mode: 'countdown', seconds: apiSeconds };
  }
  if (apiSeconds > current.seconds) {
    return current;
  }
  return { mode: 'countdown', seconds: apiSeconds };
}

export function tickRemainingDisplay(
  current: RemainingTimeDisplay,
  running: boolean,
): RemainingTimeDisplay {
  if (!running) {
    return current;
  }
  if (current.mode === 'countdown') {
    if (current.seconds <= 1) {
      return { mode: 'extra', seconds: 0 };
    }
    return { mode: 'countdown', seconds: current.seconds - 1 };
  }
  if (current.mode === 'extra') {
    return { mode: 'extra', seconds: current.seconds + 1 };
  }
  return current;
}
