'use client';

import { useEffect, useMemo, useState } from 'react';
import { SearchIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { ListPagination, paginate } from '@/components/ui/list-pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import type { Finding } from '@/lib/api-types';
import { displayFindingTitle } from '@/lib/finding-display';

const SEVERITY_FILTERS = ['All Severity', 'Critical', 'High', 'Medium', 'Low', 'Informational'] as const;

type SeverityFilter = (typeof SEVERITY_FILTERS)[number];

function severityLabel(severity: string) {
  return severity.charAt(0).toUpperCase() + severity.slice(1);
}

function severityVariant(severity: string) {
  if (severity === 'critical' || severity === 'high') return 'destructive' as const;
  if (severity === 'medium') return 'warning' as const;
  if (severity === 'low') return 'info' as const;
  return 'secondary' as const;
}

export function ScanFindingsTab({
  scanId,
  findings,
  isPending,
  isError,
  error,
  onRetry,
  onOpenFinding,
}: {
  scanId: string;
  findings: Finding[];
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  onOpenFinding: (findingId: string) => void;
}) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('All Severity');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  const scanFindings = useMemo(
    () => findings.filter((finding) => finding.scanId === scanId),
    [findings, scanId],
  );

  const filteredFindings = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return scanFindings.filter((finding) => {
      const title = displayFindingTitle(finding).toLowerCase();
      const url = (finding.affectedUrl ?? '').toLowerCase();
      const severity = severityLabel(finding.severity);
      const matchesSearch = needle.length === 0 || title.includes(needle) || url.includes(needle);
      const matchesSeverity = severityFilter === 'All Severity' || severity === severityFilter;
      return matchesSearch && matchesSeverity;
    });
  }, [scanFindings, search, severityFilter]);

  const paged = paginate(filteredFindings, page);
  if (page !== paged.currentPage) {
    setPage(paged.currentPage);
  }

  if (isPending) {
    return (
      <div aria-busy="true" aria-live="polite">
        <p className="sr-only">Loading problems</p>
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        title="Unable to load problems"
        description={error instanceof Error ? error.message : 'The API request failed.'}
        action={
          <Button type="button" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        }
      />
    );
  }

  if (scanFindings.length === 0) {
    return (
      <EmptyState
        title="No problems found"
        description="This scan did not record any problems."
      />
    );
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="relative block w-full sm:max-w-sm">
          <span className="sr-only">Search problems</span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search problems..."
            className="pl-8"
          />
        </label>
        <Select
          value={severityFilter}
          onValueChange={(value) => {
            if (typeof value === 'string') {
              setSeverityFilter(value as SeverityFilter);
              setPage(1);
            }
          }}
        >
          <SelectTrigger aria-label="Filter by severity" className="w-full sm:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SEVERITY_FILTERS.map((severity) => (
              <SelectItem key={severity} value={severity}>
                {severity}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <article className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface">
        {filteredFindings.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No matching problems" description="Try a different search or severity." />
          </div>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {paged.rows.map((finding) => {
                const title = displayFindingTitle(finding);
                return (
                  <li key={finding.id}>
                    <button
                      type="button"
                      className="flex w-full flex-col gap-2 px-4 py-3 text-left hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                      onClick={() => onOpenFinding(finding.id)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium" title={title}>
                          {title}
                        </span>
                        {finding.affectedUrl ? (
                          <span className="mt-0.5 block truncate text-sm text-muted-foreground" title={finding.affectedUrl}>
                            {finding.affectedUrl}
                          </span>
                        ) : null}
                      </span>
                      <Badge variant={severityVariant(finding.severity)}>
                        {severityLabel(finding.severity)}
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
            <ListPagination
              page={paged.currentPage}
              pageCount={paged.pageCount}
              rangeStart={paged.rangeStart}
              rangeEnd={paged.rangeEnd}
              total={filteredFindings.length}
              noun="problems"
              onPageChange={setPage}
            />
          </>
        )}
      </article>
    </div>
  );
}
