'use client';

import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ScanSummary } from '@/lib/api-types';

const BROWSER_LABELS: Record<string, string> = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: 'WebKit',
};

const METRIC_LABELS: Record<string, string> = {
  'navigation-duration': 'Page load',
  ttfb: 'Time to first byte',
  'dom-content-loaded': 'DOM content loaded',
  'first-paint': 'First paint',
  'first-contentful-paint': 'First contentful paint',
  'largest-contentful-paint': 'Largest contentful paint',
  'cumulative-layout-shift': 'Cumulative layout shift',
  'long-task-longest': 'Longest long task',
  'resource-count': 'Resources',
};

const SUMMARY_METRICS = [
  'navigation-duration',
  'largest-contentful-paint',
  'cumulative-layout-shift',
] as const;

type PerformanceSummary = NonNullable<ScanSummary['performance']>;
type PerformanceBrowser = PerformanceSummary['browsers'][number];
type PerformanceRoute = PerformanceBrowser['routes'][number];
type PerformanceMetric = PerformanceRoute['metrics'][number];

export function ScanPerformance({ scan }: { scan: ScanSummary }) {
  const performance = scan.performance;
  const browsers = performance?.browsers ?? [];
  const [selectedBrowser, setSelectedBrowser] = useState(browsers[0]?.browser ?? '');
  const [showDetails, setShowDetails] = useState(false);
  const activeBrowser = useMemo(
    () => browsers.find((browser) => browser.browser === selectedBrowser) ?? browsers[0] ?? null,
    [browsers, selectedBrowser],
  );

  if (!performance || browsers.length === 0 || activeBrowser === null) {
    return null;
  }

  return (
    <section
      className="rounded-xl border border-border bg-surface p-4"
      aria-labelledby="scan-performance"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="scan-performance" className="text-sm font-medium">
            Performance
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Browser-native measurements from each browser Performance API. Lighthouse results are
            Chromium-only laboratory audits and appear in findings.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={showDetails}
          onClick={() => setShowDetails((current) => !current)}
        >
          {showDetails ? 'Hide details' : 'Show details'}
        </Button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Performance by browser">
        {browsers.map((browser) => {
          const selected = browser.browser === activeBrowser.browser;
          return (
            <Button
              key={browser.browser}
              type="button"
              role="tab"
              size="sm"
              variant={selected ? 'default' : 'outline'}
              aria-selected={selected}
              onClick={() => setSelectedBrowser(browser.browser)}
            >
              {BROWSER_LABELS[browser.browser] ?? browser.browser}
            </Button>
          );
        })}
      </div>

      <div className="mt-3" role="tabpanel">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium">
            {BROWSER_LABELS[activeBrowser.browser] ?? activeBrowser.browser}
          </h3>
          <Badge variant="outline">Browser-native</Badge>
          {activeBrowser.lighthouse ? <Badge variant="info">Lighthouse</Badge> : null}
        </div>
        {activeBrowser.routes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No browser-native performance measurements were stored for this browser.
          </p>
        ) : showDetails ? (
          <div className="space-y-2">
            {activeBrowser.routes.map((route) => (
              <RouteDetails key={`${activeBrowser.browser}-${route.url}`} route={route} />
            ))}
          </div>
        ) : (
          <PerformanceSummaryTable routes={activeBrowser.routes} />
        )}
      </div>

      {performance.differences.length > 0 ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium">Browser differences</summary>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {performance.differences.map((difference) => (
              <li key={`${difference.routeUrl}-${difference.metricId}`}>
                {METRIC_LABELS[difference.metricId] ?? difference.metricId} on {difference.routeUrl}:{' '}
                {difference.values
                  .map(
                    (item) =>
                      `${BROWSER_LABELS[item.browser] ?? item.browser} ${formatValue(item.value, difference.unit)}`,
                  )
                  .join(', ')}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function PerformanceSummaryTable({ routes }: { routes: PerformanceRoute[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[28rem] text-left text-sm">
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th className="py-2 pr-3 font-medium">Page</th>
            {SUMMARY_METRICS.map((metricId) => (
              <th key={metricId} className="py-2 pr-3 font-medium whitespace-nowrap">
                {METRIC_LABELS[metricId]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {routes.map((route) => (
            <tr key={route.url} className="border-b border-border/70 last:border-0">
              <td className="max-w-[16rem] truncate py-2 pr-3" title={route.url}>
                {route.url}
              </td>
              {SUMMARY_METRICS.map((metricId) => (
                <td key={metricId} className="py-2 pr-3 whitespace-nowrap">
                  {formatMetric(findMetric(route, metricId))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RouteDetails({ route }: { route: PerformanceRoute }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="break-all text-sm font-medium">{route.url}</p>
      <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
        {route.metrics.map((metric) => (
          <div key={metric.id} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{METRIC_LABELS[metric.id] ?? metric.id}</dt>
            <dd>{formatMetric(metric)}</dd>
          </div>
        ))}
      </dl>
      {route.slowResources.length > 0 ? (
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
          {route.slowResources.map((resource) => (
            <li key={`${resource.name}-${resource.durationMs}`} className="break-all">
              Slow resource: {resource.name} ({resource.durationMs}ms)
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function findMetric(route: PerformanceRoute, metricId: string): PerformanceMetric | undefined {
  return route.metrics.find((metric) => metric.id === metricId);
}

function formatMetric(metric: PerformanceMetric | undefined): string {
  if (!metric) {
    return 'Unmeasured';
  }
  if (metric.status === 'unsupported') {
    return 'Unsupported';
  }
  if (metric.status === 'unmeasured' || metric.value === null) {
    return 'Unmeasured';
  }
  return formatValue(metric.value, metric.unit);
}

function formatValue(value: number, unit: string): string {
  if (unit === 'ms') {
    return `${Math.round(value)} ms`;
  }
  if (unit === 'score') {
    return value.toFixed(3);
  }
  return `${value} ${unit}`;
}
