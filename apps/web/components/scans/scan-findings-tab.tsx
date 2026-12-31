'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SearchIcon, XIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { ListPagination } from '@/components/ui/list-pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ScanFindingsListSkeleton,
  ScanFindingsRowsSkeleton,
  ScanFindingsSelectSkeleton,
} from '@/components/loading/scan-detail-skeleton';
import { apiGet } from '@/lib/api';
import type { Finding, FindingFilterOptions, PaginatedResult } from '@/lib/api-types';
import { getFindingQuery } from '@/lib/finding-query';
import { readPageParam } from '@/lib/navigation-context';
import {
  scanFindingFilterOptionsQueryKey,
  scanFindingsQueryKey,
  SETTLED_QUERY_STALE_MS,
} from '@/lib/query-keys';
import { readCachedFindingsLayout } from '@/lib/skeleton-cache';
import {
  displayFindingTitle,
  findingSeverityLabel,
  findingSeverityVariant,
} from '@/lib/finding-display';

const SEVERITY_FILTERS = ['All Severity', 'Critical', 'High', 'Medium', 'Low', 'Informational'] as const;
const FINDINGS_PAGE_SIZE = 10;

type SeverityFilter = (typeof SEVERITY_FILTERS)[number];

function severityFilterFromParam(value: string | null): SeverityFilter {
  if (!value) {
    return 'All Severity';
  }
  const labeled = `${value.charAt(0).toUpperCase()}${value.slice(1).toLowerCase()}` as SeverityFilter;
  return SEVERITY_FILTERS.includes(labeled) ? labeled : 'All Severity';
}

function severityQueryValue(filter: SeverityFilter): string | undefined {
  return filter === 'All Severity' ? undefined : filter.toLowerCase();
}

function findingsListPath(options: {
  scanId: string;
  q: string;
  severity?: string;
  page: number;
}): string {
  const params = new URLSearchParams({
    scanId: options.scanId,
    view: 'summary',
    page: String(options.page),
    limit: String(FINDINGS_PAGE_SIZE),
  });
  if (options.q.trim()) {
    params.set('q', options.q.trim());
  }
  if (options.severity) {
    params.set('severity', options.severity);
  }
  return `/findings?${params.toString()}`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('[role="textbox"], [role="combobox"], [role="listbox"], [role="dialog"]'))
  );
}

function isOverlayOpen(target: EventTarget | null): boolean {
  return (
    Boolean(getFindingQuery()) ||
    (target instanceof HTMLElement &&
      Boolean(target.closest('[role="dialog"], [data-slot="sheet-content"], [data-slot="dialog-content"]'))) ||
    Boolean(
      document.querySelector(
        '[data-slot="sheet-content"], [data-slot="dialog-content"], [role="dialog"][data-open]',
      ),
    )
  );
}

export function ScanFindingsTab({
  scanId,
  scanActive,
  problemCount,
  onOpenFinding,
}: {
  scanId: string;
  scanActive: boolean;
  problemCount: number;
  onOpenFinding: (findingId: string) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const search = searchParams.get('q') ?? '';
  const severityFilter = severityFilterFromParam(searchParams.get('severity'));
  const page = readPageParam(searchParams.get('page'));
  const [searchInput, setSearchInput] = useState(search);
  const [urlSearch, setUrlSearch] = useState(search);

  if (search !== urlSearch) {
    setUrlSearch(search);
    setSearchInput(search);
  }

  const writeFindingListQuery = useCallback(
    (next: { q?: string; severity?: SeverityFilter; page?: number }, mode: 'push' | 'replace') => {
      const liveSearch =
        typeof window === 'undefined' ? searchParams.toString() : window.location.search;
      const params = new URLSearchParams(liveSearch.startsWith('?') ? liveSearch.slice(1) : liveSearch);
      const nextSearch = next.q ?? search;
      const nextSeverity = next.severity ?? severityFilter;
      const nextPage = next.page ?? page;

      if (nextSearch.trim()) {
        params.set('q', nextSearch);
      } else {
        params.delete('q');
      }
      if (nextSeverity !== 'All Severity') {
        params.set('severity', nextSeverity);
      } else {
        params.delete('severity');
      }
      if (nextPage > 1) {
        params.set('page', String(nextPage));
      } else {
        params.delete('page');
      }

      const query = params.toString();
      const href = query ? `${pathname}?${query}` : pathname;
      if (mode === 'push') {
        router.push(href);
      } else {
        router.replace(href);
      }
    },
    [page, pathname, router, search, searchParams, severityFilter],
  );

  const clearAllFilters = useCallback(() => {
    setSearchInput('');
    writeFindingListQuery({ q: '', severity: 'All Severity', page: 1 }, 'replace');
  }, [writeFindingListQuery]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (searchInput === search) {
        return;
      }
      writeFindingListQuery({ q: searchInput, page: 1 }, 'replace');
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [search, searchInput, writeFindingListQuery]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.repeat) {
        return;
      }
      if (isOverlayOpen(event.target)) {
        return;
      }

      const isSearchShortcut =
        event.key === '/' && !event.ctrlKey && !event.metaKey && !isTypingTarget(event.target);
      const isCommandSearch =
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.shiftKey;

      if (!isSearchShortcut && !isCommandSearch) {
        return;
      }

      if (!searchInputRef.current) {
        return;
      }

      event.preventDefault();
      searchInputRef.current.focus();
      searchInputRef.current.select();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const severity = severityQueryValue(severityFilter);
  const findingsQueryKey = useMemo(
    () =>
      scanFindingsQueryKey(scanId, {
        q: search.trim() || undefined,
        severity,
        page,
        limit: FINDINGS_PAGE_SIZE,
      }),
    [page, scanId, search, severity],
  );
  const findingsQuery = useQuery({
    queryKey: findingsQueryKey,
    queryFn: async ({ signal }) => {
      const result = await apiGet<PaginatedResult<Finding>>(
        findingsListPath({ scanId, q: search, severity, page }),
        { signal },
      );
      if (signal.aborted) {
        throw new DOMException('The request was aborted.', 'AbortError');
      }
      return result;
    },
    placeholderData: keepPreviousData,
    staleTime: scanActive ? 0 : SETTLED_QUERY_STALE_MS,
    refetchOnMount: scanActive ? 'always' : true,
    refetchInterval: scanActive ? 2000 : false,
  });

  const filterOptionsQuery = useQuery({
    queryKey: scanFindingFilterOptionsQueryKey(scanId),
    queryFn: ({ signal }) =>
      apiGet<FindingFilterOptions>(`/findings/filter-options?scanId=${encodeURIComponent(scanId)}`, {
        signal,
      }),
    staleTime: scanActive ? 0 : SETTLED_QUERY_STALE_MS,
    refetchOnMount: scanActive ? 'always' : true,
  });

  const previousProblemCount = useRef(problemCount);
  useEffect(() => {
    if (!scanActive) {
      previousProblemCount.current = problemCount;
      return;
    }
    if (previousProblemCount.current === problemCount) {
      return;
    }
    previousProblemCount.current = problemCount;
    void queryClient.invalidateQueries({ queryKey: scanFindingFilterOptionsQueryKey(scanId) });
  }, [problemCount, queryClient, scanActive, scanId]);

  useEffect(() => {
    const activeKey = JSON.stringify(findingsQueryKey);
    void queryClient.cancelQueries({
      predicate: (query) => {
        const key = query.queryKey;
        if (key[0] !== 'findings' || key[1] === 'filter-options') {
          return false;
        }
        const filters = key[1];
        if (!filters || typeof filters !== 'object' || !('scanId' in filters) || !('page' in filters)) {
          return false;
        }
        return filters.scanId === scanId && JSON.stringify(key) !== activeKey;
      },
    });
  }, [findingsQueryKey, queryClient, scanId]);

  const findings = findingsQuery.data?.items ?? [];
  const total = findingsQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / FINDINGS_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rangeStart = total === 0 ? 0 : (currentPage - 1) * FINDINGS_PAGE_SIZE + 1;
  const rangeEnd = (currentPage - 1) * FINDINGS_PAGE_SIZE + findings.length;
  const filtersActive = search.trim().length > 0 || severityFilter !== 'All Severity';
  const resultSummary = `Showing ${findings.length} of ${total} problems`;
  const severityOptions = [
    'All Severity',
    ...(filterOptionsQuery.data?.severities.map((value) => findingSeverityLabel(value)) ?? []),
  ];
  if (
    severityFilter !== 'All Severity' &&
    !severityOptions.includes(severityFilter)
  ) {
    severityOptions.push(severityFilter);
  }

  useEffect(() => {
    if (
      findingsQuery.isSuccess &&
      !findingsQuery.isPlaceholderData &&
      page > pageCount
    ) {
      writeFindingListQuery({ page: pageCount }, 'replace');
    }
  }, [
    findingsQuery.isPlaceholderData,
    findingsQuery.isSuccess,
    page,
    pageCount,
    writeFindingListQuery,
  ]);

  if (findingsQuery.isPending && !findingsQuery.data) {
    const findingsLayout = readCachedFindingsLayout(queryClient, {
      scanId,
      page,
      q: search.trim() || undefined,
      severity,
      problemCount,
      filtersActive,
    });
    return (
      <ScanFindingsListSkeleton
        rowCount={findingsLayout.rowCount}
        showPagination={findingsLayout.showPagination}
        filtersActive={filtersActive}
        problemCount={filtersActive ? undefined : problemCount}
      />
    );
  }

  if (findingsQuery.isError && !findingsQuery.data) {
    return (
      <ErrorState
        title="Unable to load problems"
        description={
          findingsQuery.error instanceof Error ? findingsQuery.error.message : 'The API request failed.'
        }
        action={
          <Button type="button" variant="outline" onClick={() => void findingsQuery.refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  if (!filtersActive && problemCount === 0 && total === 0) {
    return (
      <EmptyState
        title="No problems found"
        description="This scan did not record any problems."
      />
    );
  }

  return (
    <div className="min-w-0 space-y-3" aria-busy={findingsQuery.isFetching || undefined}>
      {findingsQuery.isFetching && findingsQuery.data ? (
        <p className="sr-only" aria-live="polite">
          Updating problems
        </p>
      ) : null}
      {findingsQuery.isError && findingsQuery.data ? (
        <ErrorState
          title="Unable to update problems"
          description={
            findingsQuery.error instanceof Error ? findingsQuery.error.message : 'The API request failed.'
          }
          action={
            <Button type="button" variant="outline" onClick={() => void findingsQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative block w-full sm:max-w-sm">
          <span className="sr-only">Search problems</span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchInputRef}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search problems..."
            className="pl-8"
          />
        </label>
        {filterOptionsQuery.isPending && !filterOptionsQuery.data ? (
          <ScanFindingsSelectSkeleton />
        ) : filterOptionsQuery.isError && !filterOptionsQuery.data ? (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <p className="text-sm text-destructive" role="alert">
              Unable to load severity filters.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void filterOptionsQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : (
          <Select
            value={severityFilter}
            onValueChange={(value) => {
              if (typeof value === 'string') {
                writeFindingListQuery({ severity: value as SeverityFilter, page: 1 }, 'replace');
              }
            }}
          >
            <SelectTrigger aria-label="Filter by severity" className="w-full sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {severityOptions.map((severityOption) => (
                <SelectItem key={severityOption} value={severityOption}>
                  {severityOption}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {filtersActive ? (
          <Button type="button" variant="ghost" size="sm" onClick={clearAllFilters}>
            Clear All
          </Button>
        ) : null}
      </div>

      {filtersActive ? (
        <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
          {search.trim() ? (
            <Badge variant="outline" className="max-w-full gap-1 pr-1">
              <span className="truncate">Search: {search.trim()}</span>
              <button
                type="button"
                className="rounded-full p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label={`Remove search filter ${search.trim()}`}
                onClick={() => {
                  setSearchInput('');
                  writeFindingListQuery({ q: '', page: 1 }, 'replace');
                }}
              >
                <XIcon aria-hidden="true" className="size-3" />
              </button>
            </Badge>
          ) : null}
          {severityFilter !== 'All Severity' ? (
            <Badge variant="outline" className="gap-1 pr-1">
              <span>Severity: {severityFilter}</span>
              <button
                type="button"
                className="rounded-full p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label={`Remove severity filter ${severityFilter}`}
                onClick={() => writeFindingListQuery({ severity: 'All Severity', page: 1 }, 'replace')}
              >
                <XIcon aria-hidden="true" className="size-3" />
              </button>
            </Badge>
          ) : null}
        </div>
      ) : null}

      {findingsQuery.isFetching && !findingsQuery.data ? (
        <ScanFindingsRowsSkeleton
          {...readCachedFindingsLayout(queryClient, {
            scanId,
            page,
            q: search.trim() || undefined,
            severity,
            problemCount,
            filtersActive,
          })}
        />
      ) : (
        <article
          className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface"
          aria-busy={findingsQuery.isFetching || undefined}
        >
          {total === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No matching problems"
                description="No problems match the current search or filters."
                action={
                  filtersActive ? (
                    <Button type="button" variant="outline" size="sm" onClick={clearAllFilters}>
                      Clear All
                    </Button>
                  ) : null
                }
              />
            </div>
          ) : (
            <>
              <ul className="divide-y divide-border" data-scan-id={scanId}>
                {findings.map((finding) => {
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
                            <span
                              className="mt-0.5 block truncate text-sm text-muted-foreground"
                              title={finding.affectedUrl}
                            >
                              {finding.affectedUrl}
                            </span>
                          ) : null}
                        </span>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">
                            {finding.source === 'ai' || finding.module === 'ai'
                              ? 'AI Discovered'
                              : 'Standard Detection'}
                          </Badge>
                          <Badge variant={findingSeverityVariant(finding.severity)}>
                            {findingSeverityLabel(finding.severity)}
                          </Badge>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ListPagination
                page={currentPage}
                pageCount={pageCount}
                rangeStart={rangeStart}
                rangeEnd={rangeEnd}
                total={total}
                noun="problems"
                summary={resultSummary}
                onPageChange={(nextPage) => writeFindingListQuery({ page: nextPage }, 'push')}
              />
            </>
          )}
        </article>
      )}
    </div>
  );
}
