'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { Badge } from '@/components/ui/badge';
import { apiGet } from '@/lib/api';
import type { Finding } from '@/lib/api-types';

export default function FindingsPage() {
  const query = useQuery({
    queryKey: ['findings'],
    queryFn: () => apiGet<Finding[]>('/findings'),
  });

  return (
    <MainContent>
      <PageHeader title="Findings" description="Recorded findings from completed scans." />
      <QueryState
        isPending={query.isPending}
        isError={query.isError}
        error={query.error}
        isEmpty={(query.data?.length ?? 0) === 0}
        emptyTitle="No findings"
        emptyDescription="No findings have been recorded yet."
        onRetry={() => void query.refetch()}
      >
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {query.data?.map((finding) => (
            <li key={finding.id}>
              <Link
                href={`/findings/${finding.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40"
              >
                <span className="min-w-0 truncate">{finding.title}</span>
                <Badge className="capitalize">{finding.severity}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      </QueryState>
    </MainContent>
  );
}
