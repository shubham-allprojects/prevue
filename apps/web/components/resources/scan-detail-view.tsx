'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { Badge } from '@/components/ui/badge';
import { apiGet } from '@/lib/api';
import type { Application, Finding, ScanDetails, ScanReport } from '@/lib/api-types';
import { formatDateTime, readinessLabel } from '@/lib/format';

export function ScanDetailView({ scanId }: { scanId: string }) {
  const scanQuery = useQuery({
    queryKey: ['scan', scanId],
    queryFn: () => apiGet<ScanDetails>(`/scans/${scanId}`),
  });
  const findingsQuery = useQuery({
    queryKey: ['findings', { scanId }],
    queryFn: () => apiGet<Finding[]>(`/findings?scanId=${scanId}`),
  });
  const reportQuery = useQuery({
    queryKey: ['report', scanId],
    queryFn: () => apiGet<ScanReport>(`/scans/${scanId}/report`),
    enabled: scanQuery.data
      ? scanQuery.data.status !== 'queued' && scanQuery.data.status !== 'running'
      : false,
  });
  const applicationQuery = useQuery({
    queryKey: ['application', scanQuery.data?.applicationId],
    queryFn: () => apiGet<Application>(`/applications/${scanQuery.data?.applicationId}`),
    enabled: Boolean(scanQuery.data?.applicationId),
  });

  const scan = scanQuery.data;
  const readiness = reportQuery.data
    ? readinessLabel(reportQuery.data.readiness.verdict, scan?.status ?? '')
    : readinessLabel(null, scan?.status ?? '');

  return (
    <MainContent>
      <PageHeader title="Scan details" description={applicationQuery.data?.name ?? 'Scan record'} />
      <QueryState
        isPending={scanQuery.isPending}
        isError={scanQuery.isError}
        error={scanQuery.error}
        isEmpty={false}
        emptyTitle="Scan not found"
        emptyDescription="The requested scan is unavailable."
        onRetry={() => void scanQuery.refetch()}
      >
        {scan ? (
          <div className="space-y-4">
            <dl className="grid gap-3 rounded-xl border border-border bg-surface p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="mt-1 font-medium">{scan.status}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Readiness</dt>
                <dd className="mt-1">
                  <Badge>{readiness}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Started</dt>
                <dd className="mt-1 font-medium">{formatDateTime(scan.startedAt ?? scan.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Finished</dt>
                <dd className="mt-1 font-medium">{formatDateTime(scan.finishedAt)}</dd>
              </div>
            </dl>
            <section className="rounded-xl border border-border bg-surface">
              <h2 className="border-b border-border px-4 py-3 text-sm font-medium">Findings</h2>
              {(findingsQuery.data?.length ?? 0) === 0 ? (
                <p className="px-4 py-3 text-sm text-muted-foreground">
                  No findings recorded for this scan.
                </p>
              ) : (
                <ul>
                  {findingsQuery.data?.map((finding) => (
                    <li key={finding.id} className="border-b border-border last:border-0">
                      <Link
                        href={`/findings/${finding.id}`}
                        className="block px-4 py-3 hover:bg-muted/40"
                      >
                        {finding.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </QueryState>
    </MainContent>
  );
}
