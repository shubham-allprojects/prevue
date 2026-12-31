import lighthouse, { desktopConfig } from 'lighthouse';
import type { Result } from 'lighthouse';
import { metric, type MetricValue } from './thresholds.js';

export type LighthouseAuditSummary = {
  id: string;
  title: string;
  score: number | null;
  displayValue: string | null;
  scoreDisplayMode: string;
};

export type LighthouseRunResult = {
  url: string;
  performanceScore: number | null;
  metrics: MetricValue[];
  audits: LighthouseAuditSummary[];
  runtimeError: string | null;
};

export async function runLighthouseAudit(
  url: string,
  port: number,
  maxWaitForLoad: number,
): Promise<LighthouseRunResult> {
  const result = await lighthouse(
    url,
    {
      port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance'],
      formFactor: 'desktop',
      throttlingMethod: 'provided',
      maxWaitForLoad,
      disableStorageReset: false,
    },
    desktopConfig,
  );

  if (result === undefined) {
    throw new Error('Lighthouse did not return a result.');
  }

  return summarizeLighthouseResult(url, result.lhr);
}

export function summarizeLighthouseResult(url: string, lhr: Result): LighthouseRunResult {
  const audits = lhr.audits;
  const metrics: MetricValue[] = [
    metric('largest-contentful-paint', audits['largest-contentful-paint']?.numericValue, 'ms'),
    metric('cumulative-layout-shift', audits['cumulative-layout-shift']?.numericValue, 'score'),
    metric('total-blocking-time', audits['total-blocking-time']?.numericValue, 'ms'),
    metric('first-contentful-paint', audits['first-contentful-paint']?.numericValue, 'ms'),
    metric('speed-index', audits['speed-index']?.numericValue, 'ms'),
    metric('interactive', audits['interactive']?.numericValue, 'ms'),
    metric(
      'interaction-to-next-paint',
      audits['interaction-to-next-paint']?.numericValue,
      'ms',
    ),
    metric('performance-score', lhr.categories.performance?.score ?? null, 'score'),
  ];

  const actionable = Object.values(audits)
    .filter((audit) => {
      if (audit.scoreDisplayMode === 'informative' || audit.scoreDisplayMode === 'notApplicable') {
        return false;
      }
      if (audit.scoreDisplayMode === 'manual' || audit.scoreDisplayMode === 'error') {
        return false;
      }
      return audit.score !== null && audit.score < 1;
    })
    .slice(0, 20)
    .map((audit) => ({
      id: audit.id,
      title: audit.title,
      score: audit.score,
      displayValue: audit.displayValue ?? null,
      scoreDisplayMode: audit.scoreDisplayMode,
    }));

  return {
    url,
    performanceScore: lhr.categories.performance?.score ?? null,
    metrics,
    audits: actionable,
    runtimeError: lhr.runtimeError?.message ?? null,
  };
}
