import type { Page } from 'playwright';
import { isScanBrowser, type ScanBrowser } from '../browser/scan-browser.js';
import { metric, type MetricValue } from './thresholds.js';

export const NATIVE_DISCLAIMER =
  'These values are laboratory measurements from the browser Performance API. They are not real-user performance.';

export type MetricStatus = 'measured' | 'unsupported' | 'unmeasured';

export type NativeMetricValue = MetricValue & {
  status: MetricStatus;
};

export type SlowResource = {
  name: string;
  initiatorType: string;
  durationMs: number;
  transferSize: number | null;
};

export type NativePerformanceResult = {
  browser: ScanBrowser;
  routeUrl: string;
  measurementType: 'browser-native';
  disclaimer: string;
  supportedEntryTypes: string[];
  metrics: NativeMetricValue[];
  slowResources: SlowResource[];
};

export type PerformanceDifference = {
  routeUrl: string;
  metricId: string;
  unit: string;
  values: Array<{ browser: ScanBrowser; value: number }>;
};

export type ScanPerformanceSummary = {
  browsers: Array<{
    browser: ScanBrowser;
    lighthouse: boolean;
    native: boolean;
    routes: Array<{
      url: string;
      metrics: NativeMetricValue[];
      slowResources: SlowResource[];
    }>;
  }>;
  differences: PerformanceDifference[];
};

const SLOW_RESOURCE_MS = 1500;
const LOAD_FAIL_MS = 5000;
const LOAD_HIGH_MS = 8000;
const FCP_FAIL_MS = 1800;
const FCP_HIGH_MS = 3000;
const LCP_FAIL_MS = 2500;
const LCP_HIGH_MS = 4000;
const CLS_FAIL = 0.1;
const CLS_HIGH = 0.25;
const LONG_TASK_FAIL_MS = 200;
const TIME_DIFF_MS = 500;
const TIME_DIFF_RATIO = 0.5;
const CLS_DIFF = 0.1;

const COMPARABLE_METRICS = [
  'first-contentful-paint',
  'largest-contentful-paint',
  'cumulative-layout-shift',
  'navigation-duration',
  'ttfb',
  'long-task-longest',
] as const;

function exceedsFailThreshold(metricId: string, value: number): boolean {
  if (metricId === 'first-contentful-paint') return value > FCP_FAIL_MS;
  if (metricId === 'largest-contentful-paint') return value > LCP_FAIL_MS;
  if (metricId === 'cumulative-layout-shift') return value > CLS_FAIL;
  if (metricId === 'navigation-duration') return value > LOAD_FAIL_MS;
  if (metricId === 'long-task-longest') return value > LONG_TASK_FAIL_MS;
  return true;
}

type PagePerformanceSnapshot = {
  supportedEntryTypes: string[];
  navigation: {
    duration: number;
    ttfb: number;
    domContentLoaded: number;
  } | null;
  firstPaint: number | null;
  firstContentfulPaint: number | null;
  largestContentfulPaint: number | null;
  cumulativeLayoutShift: number | null;
  longTaskLongest: number | null;
  resources: Array<{
    name: string;
    initiatorType: string;
    duration: number;
    transferSize: number | null;
  }>;
};

export async function collectNativePerformance(
  page: Page,
  browser: ScanBrowser,
  routeUrl: string,
): Promise<NativePerformanceResult> {
  await page.waitForLoadState('load').catch(() => undefined);
  await page.waitForTimeout(750).catch(() => undefined);
  const snapshot = await page.evaluate(readPagePerformance).catch(() => null);
  if (snapshot === null) {
    return emptyNativeResult(browser, routeUrl);
  }

  const supported = new Set(snapshot.supportedEntryTypes);
  const metrics: NativeMetricValue[] = [
    measuredOrMissing('navigation-duration', snapshot.navigation?.duration ?? null, 'ms', true),
    measuredOrMissing('ttfb', snapshot.navigation?.ttfb ?? null, 'ms', true),
    measuredOrMissing(
      'dom-content-loaded',
      snapshot.navigation?.domContentLoaded ?? null,
      'ms',
      true,
    ),
    paintMetric('first-paint', snapshot.firstPaint, supported.has('paint')),
    paintMetric('first-contentful-paint', snapshot.firstContentfulPaint, supported.has('paint')),
    paintMetric(
      'largest-contentful-paint',
      snapshot.largestContentfulPaint,
      supported.has('largest-contentful-paint'),
    ),
    paintMetric(
      'cumulative-layout-shift',
      snapshot.cumulativeLayoutShift,
      supported.has('layout-shift'),
      'score',
    ),
    paintMetric('long-task-longest', snapshot.longTaskLongest, supported.has('longtask')),
    measuredOrMissing('resource-count', snapshot.resources.length, 'count', true),
  ];

  const slowResources = snapshot.resources
    .filter((resource) => resource.duration >= SLOW_RESOURCE_MS)
    .sort((left, right) => right.duration - left.duration)
    .slice(0, 8)
    .map((resource) => ({
      name: resource.name,
      initiatorType: resource.initiatorType,
      durationMs: Math.round(resource.duration),
      transferSize: resource.transferSize,
    }));

  return {
    browser,
    routeUrl,
    measurementType: 'browser-native',
    disclaimer: NATIVE_DISCLAIMER,
    supportedEntryTypes: snapshot.supportedEntryTypes,
    metrics,
    slowResources,
  };
}

export function nativeThresholds(result: NativePerformanceResult): Array<{
  checkId: string;
  metricId: string;
  outcome: 'pass' | 'fail' | 'untested';
  severity: 'high' | 'medium' | 'informational';
  observation: string;
}> {
  return [
    threshold(
      'perf.fcp',
      result,
      'first-contentful-paint',
      FCP_FAIL_MS,
      FCP_HIGH_MS,
      'ms',
      'First contentful paint',
    ),
    threshold(
      'perf.lcp',
      result,
      'largest-contentful-paint',
      LCP_FAIL_MS,
      LCP_HIGH_MS,
      'ms',
      'Largest contentful paint',
    ),
    threshold(
      'perf.cls',
      result,
      'cumulative-layout-shift',
      CLS_FAIL,
      CLS_HIGH,
      'score',
      'Cumulative layout shift',
    ),
    threshold(
      'perf.load',
      result,
      'navigation-duration',
      LOAD_FAIL_MS,
      LOAD_HIGH_MS,
      'ms',
      'Page load',
    ),
    threshold(
      'perf.long_task',
      result,
      'long-task-longest',
      LONG_TASK_FAIL_MS,
      600,
      'ms',
      'Longest JavaScript task',
    ),
  ];
}

export function compareNativePerformance(
  results: NativePerformanceResult[],
): PerformanceDifference[] {
  const byRoute = new Map<string, NativePerformanceResult[]>();
  for (const result of results) {
    const list = byRoute.get(result.routeUrl) ?? [];
    list.push(result);
    byRoute.set(result.routeUrl, list);
  }

  const differences: PerformanceDifference[] = [];
  for (const [routeUrl, routeResults] of byRoute) {
    if (routeResults.length < 2) {
      continue;
    }
    for (const metricId of COMPARABLE_METRICS) {
      const measured = routeResults.flatMap((result) => {
        const item = result.metrics.find((metricValue) => metricValue.id === metricId);
        if (item?.status !== 'measured' || item.value === null) {
          return [];
        }
        return [{ browser: result.browser, value: item.value, unit: item.unit }];
      });
      if (measured.length < 2) {
        continue;
      }
      const values = measured.map((item) => item.value);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const unit = measured[0]?.unit ?? 'ms';
      const significant =
        unit === 'score'
          ? max - min >= CLS_DIFF
          : max - min >= TIME_DIFF_MS && (min === 0 ? max >= TIME_DIFF_MS : max / min - 1 >= TIME_DIFF_RATIO);
      if (!significant || !exceedsFailThreshold(metricId, max)) {
        continue;
      }
      differences.push({
        routeUrl,
        metricId,
        unit,
        values: measured.map((item) => ({ browser: item.browser, value: item.value })),
      });
    }
  }
  return differences;
}

export function readPerformanceSummary(configSnapshot: string): ScanPerformanceSummary | null {
  try {
    const parsed = JSON.parse(configSnapshot) as { performance?: unknown };
    return readSummary(parsed.performance);
  } catch {
    return null;
  }
}

export function writePerformanceSummary(
  configSnapshot: string,
  summary: ScanPerformanceSummary,
): string {
  try {
    const parsed = JSON.parse(configSnapshot) as Record<string, unknown>;
    return JSON.stringify({ ...parsed, performance: summary });
  } catch {
    return JSON.stringify({ kind: 'scan', performance: summary });
  }
}

export function emptyPerformanceSummary(): ScanPerformanceSummary {
  return { browsers: [], differences: [] };
}

async function readPagePerformance(): Promise<PagePerformanceSnapshot> {
  const supportedEntryTypes = [...(PerformanceObserver.supportedEntryTypes ?? [])];
  const readBufferedEntries = (type: string): PerformanceEntry[] | null => {
    if (!supportedEntryTypes.includes(type)) {
      return null;
    }
    try {
      const entries: PerformanceEntry[] = [];
      const observer = new PerformanceObserver((list) => {
        entries.push(...list.getEntries());
      });
      observer.observe({ type, buffered: true });
      entries.push(...observer.takeRecords());
      observer.disconnect();
      return entries;
    } catch {
      return [];
    }
  };
  const navigationEntry = performance.getEntriesByType('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  const paints = performance.getEntriesByType('paint');
  const firstPaint = paints.find((entry) => entry.name === 'first-paint')?.startTime ?? null;
  const firstContentfulPaint =
    paints.find((entry) => entry.name === 'first-contentful-paint')?.startTime ?? null;

  const lcpEntries = readBufferedEntries('largest-contentful-paint');
  const lastLcp = lcpEntries?.[lcpEntries.length - 1];
  const largestContentfulPaint = lcpEntries === null ? null : (lastLcp?.startTime ?? null);

  const shiftEntries = readBufferedEntries('layout-shift') as Array<
    PerformanceEntry & { value?: number; hadRecentInput?: boolean }
  > | null;
  const cumulativeLayoutShift =
    shiftEntries === null
      ? null
      : shiftEntries
          .filter((entry) => entry.hadRecentInput !== true)
          .reduce((total, entry) => total + (entry.value ?? 0), 0);

  const taskEntries = readBufferedEntries('longtask');
  const longTaskLongest =
    taskEntries === null
      ? null
      : taskEntries.reduce((longest, entry) => Math.max(longest, entry.duration), 0);

  const resources = performance.getEntriesByType('resource').map((entry) => {
    const resource = entry as PerformanceResourceTiming;
    return {
      name: resource.name,
      initiatorType: resource.initiatorType,
      duration: resource.duration,
      transferSize: Number.isFinite(resource.transferSize) ? resource.transferSize : null,
    };
  });

  return {
    supportedEntryTypes,
    navigation: navigationEntry
      ? {
          duration: navigationEntry.duration,
          ttfb: Math.max(0, navigationEntry.responseStart - navigationEntry.requestStart),
          domContentLoaded: navigationEntry.domContentLoadedEventEnd,
        }
      : null,
    firstPaint,
    firstContentfulPaint,
    largestContentfulPaint,
    cumulativeLayoutShift,
    longTaskLongest,
    resources,
  };
}

function emptyNativeResult(browser: ScanBrowser, routeUrl: string): NativePerformanceResult {
  return {
    browser,
    routeUrl,
    measurementType: 'browser-native',
    disclaimer: NATIVE_DISCLAIMER,
    supportedEntryTypes: [],
    metrics: [
      measuredOrMissing('navigation-duration', null, 'ms', true),
      measuredOrMissing('ttfb', null, 'ms', true),
      measuredOrMissing('dom-content-loaded', null, 'ms', true),
      paintMetric('first-paint', null, false),
      paintMetric('first-contentful-paint', null, false),
      paintMetric('largest-contentful-paint', null, false),
      paintMetric('cumulative-layout-shift', null, false, 'score'),
      paintMetric('long-task-longest', null, false),
      measuredOrMissing('resource-count', null, 'count', true),
    ],
    slowResources: [],
  };
}

function measuredOrMissing(
  id: string,
  value: number | null,
  unit: string,
  supported: boolean,
): NativeMetricValue {
  if (!supported) {
    return { ...metric(id, null, unit), status: 'unsupported' };
  }
  if (value === null || !Number.isFinite(value)) {
    return { ...metric(id, null, unit), status: 'unmeasured' };
  }
  return { ...metric(id, value, unit), status: 'measured' };
}

function paintMetric(
  id: string,
  value: number | null,
  supported: boolean,
  unit = 'ms',
): NativeMetricValue {
  return measuredOrMissing(id, value, unit, supported);
}

function threshold(
  checkId: string,
  result: NativePerformanceResult,
  metricId: string,
  failAbove: number,
  highAbove: number,
  unit: string,
  label: string,
): {
  checkId: string;
  metricId: string;
  outcome: 'pass' | 'fail' | 'untested';
  severity: 'high' | 'medium' | 'informational';
  observation: string;
} {
  const item = result.metrics.find((metricValue) => metricValue.id === metricId);
  if (item?.status !== 'measured' || item.value === null) {
    return {
      checkId,
      metricId,
      outcome: 'untested',
      severity: 'informational',
      observation: `${label} was ${item?.status ?? 'unmeasured'} in ${result.browser} on ${result.routeUrl}.`,
    };
  }
  const failed = item.value > failAbove;
  return {
    checkId,
    metricId,
    outcome: failed ? 'fail' : 'pass',
    severity: failed ? (item.value > highAbove ? 'high' : 'medium') : 'informational',
    observation: `${label} measured ${formatMetric(item.value, unit)} in ${result.browser} on ${result.routeUrl}.`,
  };
}

function formatMetric(value: number, unit: string): string {
  if (unit === 'score') {
    return value.toFixed(3);
  }
  if (unit === 'ms') {
    return `${Math.round(value)}ms`;
  }
  return `${value} ${unit}`;
}

function readSummary(value: unknown): ScanPerformanceSummary | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const summary = value as Partial<ScanPerformanceSummary>;
  if (!Array.isArray(summary.browsers) || !Array.isArray(summary.differences)) {
    return null;
  }
  return {
    browsers: summary.browsers.flatMap((item) => {
      if (item === null || typeof item !== 'object' || !isScanBrowser(item.browser)) {
        return [];
      }
      return [
        {
          browser: item.browser,
          lighthouse: item.lighthouse === true,
          native: item.native === true,
          routes: Array.isArray(item.routes) ? item.routes : [],
        },
      ];
    }),
    differences: summary.differences.filter(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        typeof item.routeUrl === 'string' &&
        typeof item.metricId === 'string',
    ),
  };
}
