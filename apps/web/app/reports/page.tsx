'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { apiGet } from '@/lib/api';
import type { Application, ScanSummary } from '@/lib/api-types';
import { formatDateTime, isTerminalScan } from '@/lib/format';

export default function ReportsPage() {
  const scansQuery = useQuery({
    queryKey: ['scans'],
    queryFn: () => apiGet<ScanSummary[]>('/scans'),
  });
  const applicationsQuery = useQuery({
    queryKey: ['applications'],
    queryFn: () => apiGet<Application[]>('/applications'),
  });

  const applications = new Map((applicationsQuery.data ?? []).map((item) => [item.id, item]));
  const reports = (scansQuery.data ?? []).filter((scan) => isTerminalScan(scan.status));

  return (
    <MainContent>
      <PageHeader title="Reports" description="Readiness reports for completed scans." />
      <QueryState
        isPending={scansQuery.isPending || applicationsQuery.isPending}
        isError={scansQuery.isError || applicationsQuery.isError}
        error={scansQuery.error ?? applicationsQuery.error}
        isEmpty={reports.length === 0}
        emptyTitle="No reports"
        emptyDescription="Reports become available after a scan reaches a terminal state."
        onRetry={() => {
          void scansQuery.refetch();
          void applicationsQuery.refetch();
        }}
      >
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {reports.map((scan) => (
            <li key={scan.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">
                  {applications.get(scan.applicationId)?.name ?? scan.id}
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatDateTime(scan.finishedAt ?? scan.createdAt)}
                </p>
              </div>
              <Link
                href={`/scans/${scan.id}`}
                className="text-sm underline-offset-4 hover:underline"
              >
                Open scan
              </Link>
            </li>
          ))}
        </ul>
      </QueryState>
    </MainContent>
  );
}
