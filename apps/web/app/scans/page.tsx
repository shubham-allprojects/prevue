'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { buttonVariants } from '@/components/ui/button';
import { apiGet } from '@/lib/api';
import type { Application, ScanSummary } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';

export default function ScansPage() {
  const scansQuery = useQuery({
    queryKey: ['scans'],
    queryFn: () => apiGet<ScanSummary[]>('/scans'),
  });
  const applicationsQuery = useQuery({
    queryKey: ['applications'],
    queryFn: () => apiGet<Application[]>('/applications'),
  });

  const applications = new Map((applicationsQuery.data ?? []).map((item) => [item.id, item]));

  return (
    <MainContent>
      <PageHeader
        title="Scans"
        description="Scan history across registered applications."
        actions={
          <Link href="/scans/new" className={buttonVariants()}>
            New Scan
          </Link>
        }
      />
      <QueryState
        isPending={scansQuery.isPending || applicationsQuery.isPending}
        isError={scansQuery.isError || applicationsQuery.isError}
        error={scansQuery.error ?? applicationsQuery.error}
        isEmpty={(scansQuery.data?.length ?? 0) === 0}
        emptyTitle="No scans"
        emptyDescription="No scans have been recorded yet."
        onRetry={() => {
          void scansQuery.refetch();
          void applicationsQuery.refetch();
        }}
      >
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {scansQuery.data?.map((scan) => (
            <li key={scan.id}>
              <Link href={`/scans/${scan.id}`} className="block px-4 py-3 hover:bg-muted/40">
                <p className="font-medium">
                  {applications.get(scan.applicationId)?.name ?? scan.id}
                </p>
                <p className="text-sm text-muted-foreground">
                  {scan.status} · {formatDateTime(scan.finishedAt ?? scan.createdAt)}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      </QueryState>
    </MainContent>
  );
}
