export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function isOpenFinding(status: string): boolean {
  return status === 'open' || status === 'reopened';
}

export function isTerminalScan(status: string): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

export function readinessLabel(verdict: string | null | undefined, status: string): string {
  if (status === 'queued' || status === 'running') {
    return 'In progress';
  }
  if (verdict === 'ready') {
    return 'Ready for QA';
  }
  if (verdict === 'ready_with_warnings') {
    return 'With Warnings';
  }
  if (verdict === 'not_ready') {
    return 'Not Ready';
  }
  return 'Unavailable';
}
