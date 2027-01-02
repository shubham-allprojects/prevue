'use client';

import { useEffect, useId, useState } from 'react';
import { cn } from '@/lib/utils';
import { completedScanDurationLabel } from '@/lib/scan-duration';
import {
  displayFromSeconds,
  REMAINING_TIME_WAIT_MS,
  remainingTimeLabel,
  showsCalculatingRemainingTime,
  showsRemainingTime,
  syncRemainingDisplay,
  tickRemainingDisplay,
} from '@/lib/scan-remaining-time';
import { scanStageLabel, scanStatusLabel } from '@/lib/scan-status';

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}

function browserLabel(browser: string): string {
  if (browser === 'firefox') return 'Firefox';
  if (browser === 'webkit') return 'WebKit';
  if (browser === 'chromium') return 'Chromium';
  return browser;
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
  const [view, setView] = useState(() => ({
    display: displayFromSeconds(estimatedRemainingSeconds),
    estimatedRemainingSeconds,
    status,
  }));
  const waitKey = `${status}:${view.display.mode}`;
  const [expiredWaitKey, setExpiredWaitKey] = useState<string | null>(null);
  const waitExpired = expiredWaitKey === waitKey;
  const calculating = showsCalculatingRemainingTime(view.display, status, waitExpired);

  // A new estimate may lower the countdown, but it must not increase the visible time.
  // Keep the estimate source and the visible display in one update so a later estimate
  // cannot leave the first visit stuck on "unavailable".
  if (view.estimatedRemainingSeconds !== estimatedRemainingSeconds || view.status !== status) {
    const nextDisplay =
      view.status !== status && status !== 'running' && status !== 'paused'
        ? displayFromSeconds(estimatedRemainingSeconds)
        : syncRemainingDisplay(view.display, estimatedRemainingSeconds);
    setView({
      display: nextDisplay,
      estimatedRemainingSeconds,
      status,
    });
  }

  useEffect(() => {
    if (!ticking) {
      return;
    }
    const timer = window.setInterval(() => {
      setView((current) => ({
        ...current,
        display: tickRemainingDisplay(current.display, true),
      }));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  useEffect(() => {
    if (view.display.mode !== 'unavailable' || status === 'queued') {
      return;
    }
    const timer = window.setTimeout(() => {
      setExpiredWaitKey(waitKey);
    }, REMAINING_TIME_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [status, view.display.mode, waitKey]);

  if (!showsRemainingTime(status)) {
    return null;
  }

  if (calculating) {
    return (
      <p
        className="mt-2 text-xs text-muted-foreground"
        role="status"
        aria-live="polite"
        aria-label="Calculating remaining time"
      >
        Calculating
        <span className="calculating-ellipsis" aria-hidden="true" />
      </p>
    );
  }

  return (
    <p className="mt-2 text-xs text-muted-foreground tabular-nums">
      {remainingTimeLabel(view.display)}
    </p>
  );
}

export function ScanProgress({
  status,
  currentStage,
  progressPercent,
  estimatedRemainingSeconds = null,
  startedAt = null,
  finishedAt = null,
  createdAt = null,
  aiUsage,
  currentBrowser = null,
}: {
  status: string;
  currentStage: string | null;
  progressPercent: number;
  estimatedRemainingSeconds?: number | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt?: string | null;
  aiUsage?: {
    pagesExplored: number;
    testsExecuted: number;
    findingsDiscovered: number;
    currentActivity: string | null;
  } | null;
  currentBrowser?: string | null;
}) {
  const rawPercent = clampPercent(progressPercent);
  const percent = status === 'completed' ? rawPercent : Math.min(rawPercent, 99);
  const running = status === 'running' || status === 'queued';
  const active = running || status === 'paused';
  const indeterminate = running && percent <= 0;
  const progressId = `scan-progress-${useId().replace(/:/g, '')}`;
  const label = active ? scanStageLabel(currentStage, status) : scanStatusLabel(status);
  const completedDuration = completedScanDurationLabel({
    status,
    startedAt,
    finishedAt,
    createdAt,
  });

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
            <p className="text-xs text-muted-foreground">
              {scanStatusLabel(status)}
              {currentBrowser ? ` · ${browserLabel(currentBrowser)}` : ''}
            </p>
          ) : null}
        </div>
        <p className="text-sm font-medium tabular-nums" aria-live="polite">
          {percent}%
        </p>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-muted"
        role={active ? 'progressbar' : undefined}
        aria-valuemin={active ? 0 : undefined}
        aria-valuemax={active ? 100 : undefined}
        aria-valuenow={active && !indeterminate ? percent : undefined}
        aria-label={active ? 'Scan progress' : undefined}
        aria-hidden={active ? undefined : true}
      >
        {/* SVG width is not a CSS style attribute, so the page CSP cannot block the fill. */}
        <svg
          className={cn('block h-full w-full', progressTone(status).replace('bg-', 'text-'))}
          aria-hidden="true"
        >
          <defs>
            <clipPath id={`${progressId}-clip`}>
              <rect
                className="transition-[width] duration-700 ease-out motion-reduce:transition-none"
                width={`${percent}%`}
                height="100%"
              />
            </clipPath>
            <linearGradient id={`${progressId}-sheen`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="white" stopOpacity="0" />
              <stop offset="50%" stopColor="white" stopOpacity="0.42" />
              <stop offset="100%" stopColor="white" stopOpacity="0" />
            </linearGradient>
          </defs>
          {indeterminate ? (
            <rect
              className="scan-progress-indeterminate"
              width="34%"
              height="100%"
              fill="currentColor"
            />
          ) : (
            <g clipPath={`url(#${progressId}-clip)`}>
              <rect width="100%" height="100%" fill="currentColor" />
              {running ? (
                <rect
                  className="scan-progress-sheen"
                  width="38%"
                  height="100%"
                  fill={`url(#${progressId}-sheen)`}
                />
              ) : null}
            </g>
          )}
        </svg>
      </div>
      {active ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Scanning may take several minutes. Please wait while we finish checking this site.
        </p>
      ) : null}
      <ScanRemainingTime
        status={status}
        estimatedRemainingSeconds={estimatedRemainingSeconds ?? null}
      />
      {completedDuration ? (
        <p className="mt-2 text-xs text-muted-foreground tabular-nums">
          Scan took {completedDuration}
        </p>
      ) : null}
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
