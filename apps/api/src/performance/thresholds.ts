export type MetricValue = {
  id: string;
  value: number | null;
  unit: string;
  available: boolean;
};

export type ThresholdResult = {
  checkId: string;
  metricId: string;
  outcome: 'pass' | 'fail' | 'untested';
  severity: 'critical' | 'high' | 'medium' | 'low' | 'informational';
  threshold: number | null;
  comparison: 'max' | 'min' | null;
};

const THRESHOLDS: Array<{
  checkId: string;
  metricId: string;
  failAbove?: number;
  failBelow?: number;
  highAbove?: number;
  highBelow?: number;
}> = [
  { checkId: 'perf.lcp', metricId: 'largest-contentful-paint', failAbove: 2500, highAbove: 4000 },
  { checkId: 'perf.cls', metricId: 'cumulative-layout-shift', failAbove: 0.1, highAbove: 0.25 },
  { checkId: 'perf.tbt', metricId: 'total-blocking-time', failAbove: 200, highAbove: 600 },
  { checkId: 'perf.fcp', metricId: 'first-contentful-paint', failAbove: 1800, highAbove: 3000 },
  { checkId: 'perf.inp', metricId: 'interaction-to-next-paint', failAbove: 200, highAbove: 500 },
  { checkId: 'perf.score', metricId: 'performance-score', failBelow: 0.9, highBelow: 0.5 },
];

export function evaluateThresholds(metrics: MetricValue[]): ThresholdResult[] {
  return THRESHOLDS.map((rule) => {
    const metric = metrics.find((item) => item.id === rule.metricId);
    if (metric === undefined || !metric.available || metric.value === null) {
      return {
        checkId: rule.checkId,
        metricId: rule.metricId,
        outcome: 'untested',
        severity: 'informational',
        threshold: rule.failAbove ?? rule.failBelow ?? null,
        comparison:
          rule.failAbove === undefined ? (rule.failBelow === undefined ? null : 'min') : 'max',
      };
    }

    const failed =
      (rule.failAbove !== undefined && metric.value > rule.failAbove) ||
      (rule.failBelow !== undefined && metric.value < rule.failBelow);
    const severe =
      (rule.highAbove !== undefined && metric.value > rule.highAbove) ||
      (rule.highBelow !== undefined && metric.value < rule.highBelow);

    return {
      checkId: rule.checkId,
      metricId: rule.metricId,
      outcome: failed ? 'fail' : 'pass',
      severity: failed ? (severe ? 'high' : 'medium') : 'informational',
      threshold: rule.failAbove ?? rule.failBelow ?? null,
      comparison: rule.failAbove === undefined ? 'min' : 'max',
    };
  });
}

export function metric(id: string, value: number | null | undefined, unit: string): MetricValue {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return { id, value: null, unit, available: false };
  }
  return { id, value, unit, available: true };
}
