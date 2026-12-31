'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AppWindowIcon, BugIcon, ClipboardCheckIcon, PlayIcon, ScanSearchIcon } from 'lucide-react';
import { DashboardSkeleton } from '@/components/dashboard/dashboard-skeleton';
import { MetricCard } from '@/components/dashboard/metric-card';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchDashboardData } from '@/lib/dashboard';
import { formatDateTime, formatTime, readinessLabel } from '@/lib/format';
import { cn } from 'cn';

const FindingsChart = dynamic(
  () => import('@/components/dashboard/findings-chart').then((module) => module.FindingsChart),
  {
    ssr: false,
    loading: () => <Skeleton className="h-40 w-full rounded-xl" />,
  },
);

function readinessVariant(label: string) {
  if (label === 'Ready for QA') return 'success' as const;
  if (label === 'With Warnings') return 'warning' as const;
  if (label === 'Not Ready') return 'destructive' as const;
  return 'secondary' as const;
}

function severityVariant(severity: string) {
  if (severity === 'critical' || severity === 'high') return 'destructive' as const;
  if (severity === 'medium') return 'warning' as const;
  if (severity === 'low') return 'success' as const;
  return 'secondary' as const;
}

export function DashboardView() {
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: fetchDashboardData,
  });

  return (
    <MainContent className="max-w-none">
      <PageHeader
        title="Dashboard"
        description="Pre-QA testing overview and application quality insights"
        actions={
          <Link href="/scans/new" className={cn(buttonVariants(), 'gap-1.5')}>
            <PlayIcon />
            New Scan
          </Link>
        }
      />

      {query.isPending ? (
        <div aria-busy="true" aria-live="polite">
          <p className="sr-only">Loading dashboard</p>
          <DashboardSkeleton />
        </div>
      ) : null}

      {query.isError ? (
        <ErrorState
          title="Unable to load dashboard"
          description={
            query.error instanceof Error ? query.error.message : 'The API request failed.'
          }
          action={
            <Button type="button" variant="outline" onClick={() => void query.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {query.data ? (
        <div className="min-w-0 space-y-4">
          <section
            className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4"
            aria-label="Summary metrics"
          >
            <MetricCard
              label="Applications"
              value={String(query.data.applications.length)}
              hint="Registered applications"
              icon={AppWindowIcon}
              tone="warning"
            />
            <MetricCard
              label="Total Scans"
              value={String(query.data.scans.length)}
              hint="Across all applications"
              icon={ScanSearchIcon}
              tone="info"
            />
            <MetricCard
              label="Open Findings"
              value={String(query.data.openFindings.length)}
              hint={
                query.data.introducedSinceLastScan === null
                  ? 'Unresolved findings'
                  : `${query.data.introducedSinceLastScan} introduced in latest scan`
              }
              icon={BugIcon}
              tone="danger"
            />
            <MetricCard
              label="Ready for QA"
              value={String(query.data.readyApplications)}
              hint="Applications (no blockers)"
              icon={ClipboardCheckIcon}
              tone="success"
            />
          </section>

          <section className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
            <article className="min-w-0 rounded-xl border border-border bg-surface shadow-xs">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <h2 className="text-sm font-medium">Recent Scans</h2>
                <Link href="/scans" className="text-sm text-muted-foreground hover:text-foreground">
                  View All →
                </Link>
              </div>
              {query.data.recentScans.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    title="No scans yet"
                    description="Run a scan to populate recent activity."
                    action={
                      <Link href="/scans/new" className={buttonVariants({ variant: 'outline' })}>
                        New Scan
                      </Link>
                    }
                  />
                </div>
              ) : (
                <div className="max-w-full overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-left text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b border-border">
                        <th className="px-4 py-2 font-medium">Application</th>
                        <th className="px-4 py-2 font-medium">Scan Time</th>
                        <th className="px-4 py-2 font-medium">Findings</th>
                        <th className="px-4 py-2 font-medium">Readiness</th>
                      </tr>
                    </thead>
                    <tbody>
                      {query.data.recentScans.map((row) => {
                        const label = readinessLabel(row.readiness, row.scan.status);
                        return (
                          <tr key={row.scan.id} className="border-b border-border last:border-0">
                            <td className="max-w-xs px-4 py-3">
                              <Link
                                href={`/scans/${row.scan.id}`}
                                className="block rounded-md outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                              >
                                <span className="block truncate font-medium">
                                  {row.application?.name ?? 'Unknown application'}
                                </span>
                                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                  {row.application?.baseUrl ?? row.scan.applicationId}
                                </span>
                              </Link>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                              {formatDateTime(row.scan.finishedAt ?? row.scan.createdAt)}
                            </td>
                            <td className="px-4 py-3">{row.findingsCount ?? '—'}</td>
                            <td className="px-4 py-3">
                              <Badge variant={readinessVariant(label)}>{label}</Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </article>

            <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
              <h2 className="text-sm font-medium">Overall Findings</h2>
              <div className="mt-4">
                {query.data.overallFindingsCount === 0 ? (
                  <EmptyState
                    title="No findings yet"
                    description="Finding severity distribution appears after scans record issues."
                  />
                ) : (
                  <FindingsChart
                    counts={query.data.severityCounts}
                    total={query.data.overallFindingsCount}
                  />
                )}
              </div>
            </article>
          </section>

          <section className="grid min-w-0 gap-3 xl:grid-cols-2">
            <article className="min-w-0 rounded-xl border border-border bg-surface shadow-xs">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <h2 className="text-sm font-medium">Latest Findings</h2>
                <Link
                  href="/findings"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  View All →
                </Link>
              </div>
              {query.data.latestFindings.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    title="No findings yet"
                    description="Latest findings will appear here after a scan records issues."
                  />
                </div>
              ) : (
                <ul>
                  {query.data.latestFindings.map((finding) => {
                    const application = query.data.applications.find(
                      (item) => item.id === finding.applicationId,
                    );
                    return (
                      <li key={finding.id} className="border-b border-border last:border-0">
                        <Link
                          href={`/findings/${finding.id}`}
                          className="flex items-start justify-between gap-3 px-4 py-3 outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{finding.title}</span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {application?.name ?? 'Unknown application'} · {finding.module}
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            <Badge
                              variant={severityVariant(finding.severity)}
                              className="capitalize"
                            >
                              {finding.severity}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              {formatTime(finding.createdAt)}
                            </span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </article>

            <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
              <h2 className="text-sm font-medium">Test Coverage</h2>
              {query.data.latestScanId === null ? (
                <div className="mt-4">
                  <EmptyState
                    title="No coverage yet"
                    description="Coverage is calculated from the latest completed scan."
                  />
                </div>
              ) : (
                <ul className="mt-4 space-y-3">
                  {query.data.coverage.map((row) => (
                    <li
                      key={row.id}
                      className="grid grid-cols-[8.5rem_minmax(0,1fr)_3rem] items-center gap-3 text-sm"
                    >
                      <span>{row.label}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full rounded-full bg-success"
                          style={{ width: `${row.percent ?? 0}%` }}
                        />
                      </span>
                      <span className="text-right text-muted-foreground">
                        {row.percent === null ? '—' : `${row.percent}%`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>
        </div>
      ) : null}
    </MainContent>
  );
}
