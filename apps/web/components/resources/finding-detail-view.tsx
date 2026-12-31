'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { Badge } from '@/components/ui/badge';
import { apiGet } from '@/lib/api';
import type { Application, Finding } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';

export function FindingDetailView({ findingId }: { findingId: string }) {
  const findingQuery = useQuery({
    queryKey: ['finding', findingId],
    queryFn: () => apiGet<Finding>(`/findings/${findingId}`),
  });
  const applicationQuery = useQuery({
    queryKey: ['application', findingQuery.data?.applicationId],
    queryFn: () => apiGet<Application>(`/applications/${findingQuery.data?.applicationId}`),
    enabled: Boolean(findingQuery.data?.applicationId),
  });

  const finding = findingQuery.data;

  return (
    <MainContent>
      <PageHeader title="Finding details" description={finding?.title ?? 'Finding record'} />
      <QueryState
        isPending={findingQuery.isPending}
        isError={findingQuery.isError}
        error={findingQuery.error}
        isEmpty={false}
        emptyTitle="Finding not found"
        emptyDescription="The requested finding is unavailable."
        onRetry={() => void findingQuery.refetch()}
      >
        {finding ? (
          <div className="space-y-4 rounded-xl border border-border bg-surface p-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge className="capitalize">{finding.severity}</Badge>
              <Badge variant="outline">{finding.status}</Badge>
              <Badge variant="secondary">{finding.module}</Badge>
            </div>
            <p>{finding.rootCause ?? finding.title}</p>
            <p className="text-muted-foreground">
              {applicationQuery.data?.name ?? finding.applicationId} · {formatDateTime(finding.createdAt)}
            </p>
            <Link
              href={`/scans/${finding.scanId}`}
              className="text-sm underline-offset-4 hover:underline"
            >
              Open related scan
            </Link>
          </div>
        ) : null}
      </QueryState>
    </MainContent>
  );
}
