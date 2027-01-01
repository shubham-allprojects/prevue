'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import {
  displayFromSeconds,
  remainingTimeLabel,
  showsRemainingTime,
  syncRemainingDisplay,
  tickRemainingDisplay,
  type RemainingTimeDisplay,
} from '@/lib/scan-remaining-time';
import { scanStageLabel, scanStatusLabel } from '@/lib/scan-status';

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}

function progressTone(status: string): string {
  if (status === 'completed') return 'bg-success';
  if (status === 'failed') return 'bg-destructive';
  if (status === 'cancelled') return 'bg-muted-foreground/50';
  if (status === 'paused') return 'bg-warning';
  return 'bg-info';
}

function ScanRemainingTime({
  status,
  estimatedRemainingSeconds,
}: {
  status: string;
  estimatedRemainingSeconds: number | null;
}) {
  const ticking = status === 'running';
  const [display, setDisplay] = useState<RemainingTimeDisplay>(() =>
    displayFromSeconds(estimatedRemainingSeconds),
  );
  const [source, setSource] = useState({ estimatedRemainingSeconds, status });

  // A new estimate may lower the countdown, but it must not increase the visible time.
  if (source.estimatedRemainingSeconds !== estimatedRemainingSeconds || source.status !== status) {
    setSource({ estimatedRemainingSeconds, status });
    setDisplay((current) =>
      source.status !== status && status !== 'running' && status !== 'paused'
        ? displayFromSeconds(estimatedRemainingSeconds)
        : syncRemainingDisplay(current, estimatedRemainingSeconds),
    );
  }

  useEffect(() => {
    if (!ticking) {
      return;
    }
    const timer = window.setInterval(() => {
      setDisplay((current) => tickRemainingDisplay(current, true));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  if (!showsRemainingTime(status)) {
    return null;
  }

  return (
    <p className="mt-2 text-xs text-muted-foreground tabular-nums">{remainingTimeLabel(display)}</p>
  );
}

export function ScanProgress({
  status,
  currentStage,
  progressPercent,
  estimatedRemainingSeconds = null,
  aiUsage,
}: {
  status: string;
  currentStage: string | null;
  progressPercent: number;
  estimatedRemainingSeconds?: number | null;
  aiUsage?: {
    pagesExplored: number;
    testsExecuted: number;
    findingsDiscovered: number;
    currentActivity: string | null;
  } | null;
}) {
  const rawPercent = clampPercent(progressPercent);
  const percent = status === 'completed' ? rawPercent : Math.min(rawPercent, 99);
  const running = status === 'running' || status === 'queued';
  const active = running || status === 'paused';
  const label = active ? scanStageLabel(currentStage, status) : scanStatusLabel(status);

  return (
    <article
      className={cn(
        'rounded-xl border bg-surface p-4',
        status === 'paused' ? 'border-warning/40' : 'border-border',
        status === 'failed' ? 'border-destructive/30' : null,
        status === 'completed' ? 'border-success/30' : null,
      )}
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{label}</p>
          {active ? (
            <p className="text-xs text-muted-foreground">{scanStatusLabel(status)}</p>
          ) : null}
        </div>
        <p className="text-sm font-medium tabular-nums" aria-live="polite">
          {percent}%
        </p>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="Scan progress"
      >
        {/* SVG width is not a CSS style attribute, so the page CSP cannot block the fill. */}
        <svg
          className={cn(
            'block h-full w-full',
            progressTone(status).replace('bg-', 'text-'),
            running ? 'scan-progress-running' : null,
          )}
          aria-hidden="true"
        >
          <rect
            className="transition-[width] duration-500 ease-out motion-reduce:transition-none"
            width={`${percent}%`}
            height="100%"
            fill="currentColor"
          />
        </svg>
      </div>
      <ScanRemainingTime
        status={status}
        estimatedRemainingSeconds={estimatedRemainingSeconds ?? null}
      />
      {aiUsage ? (
        <div className="mt-3 space-y-1 text-xs text-muted-foreground">
          {aiUsage.currentActivity ? <p>{aiUsage.currentActivity}</p> : null}
          <p>
            Pages explored: {aiUsage.pagesExplored} · Tests executed: {aiUsage.testsExecuted} · New
            findings: {aiUsage.findingsDiscovered}
          </p>
        </div>
      ) : null}
    </article>
  );
}
