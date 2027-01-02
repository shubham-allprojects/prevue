export function isActiveScan(status: string): boolean {
  return status === 'queued' || status === 'running' || status === 'paused';
}

export function isPausableScan(status: string): boolean {
  return status === 'queued' || status === 'running' || status === 'paused';
}

export function scanStatusLabel(status: string): string {
  if (status === 'completed') return 'Completed';
  if (status === 'failed') return 'Failed';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'paused') return 'Paused';
  if (status === 'queued') return 'Queued';
  if (status === 'running') return 'Running';
  return status;
}

export function scanStatusVariant(status: string) {
  if (status === 'completed') return 'success' as const;
  if (status === 'failed') return 'destructive' as const;
  if (status === 'paused') return 'warning' as const;
  if (status === 'cancelled') return 'secondary' as const;
  if (status === 'running' || status === 'queued') return 'info' as const;
  return 'secondary' as const;
}

export function scanStageLabel(stage: string | null, status: string): string {
  if (status === 'paused') return 'Paused';
  if (status === 'queued' || stage === 'queued') return 'Waiting to start';
  if (!stage) return scanStatusLabel(status);
  if (stage === 'browsers') return 'Detecting browsers';
  if (stage === 'cross_layer') return 'Checking workflows';
  if (stage === 'comparison') return 'Comparing browsers';
  if (stage === 'ai_explore') return 'AI exploratory testing';
  if (stage === 'completed' || stage === 'failed' || stage === 'cancelled') {
    return scanStatusLabel(stage);
  }
  return stage.charAt(0).toUpperCase() + stage.slice(1).replaceAll('_', ' ');
}

export function problemCountLabel(count: number): string {
  if (count === 1) return '1 problem';
  return `${count} problems`;
}
