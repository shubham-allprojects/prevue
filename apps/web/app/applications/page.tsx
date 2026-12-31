'use client';

import { useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { apiGet } from '@/lib/api';
import type { Application } from '@/lib/api-types';

export default function ApplicationsPage() {
  const query = useQuery({
    queryKey: ['applications'],
    queryFn: () => apiGet<Application[]>('/applications'),
  });

  return (
    <MainContent>
      <PageHeader title="Applications" description="Registered target applications." />
      <QueryState
        isPending={query.isPending}
        isError={query.isError}
        error={query.error}
        isEmpty={(query.data?.length ?? 0) === 0}
        emptyTitle="No applications"
        emptyDescription="No target applications are registered yet."
        onRetry={() => void query.refetch()}
      >
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {query.data?.map((application) => (
            <li key={application.id} className="px-4 py-3">
              <p className="font-medium">{application.name}</p>
              <p className="text-sm text-muted-foreground">{application.baseUrl}</p>
            </li>
          ))}
        </ul>
      </QueryState>
    </MainContent>
  );
}
