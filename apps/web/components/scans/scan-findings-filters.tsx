'use client';

import type { RefObject } from 'react';
import dynamic from 'next/dynamic';
import { SearchIcon, XIcon } from 'lucide-react';
import { ScanFindingsSelectSkeleton } from '@/components/loading/scan-detail-skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { severityFilterFromParam } from '@/lib/finding-list-query';
import type { FindingFilters } from '@/lib/use-finding-filters';

const SeverityFilterSelect = dynamic(
  () =>
    import('@/components/scans/severity-filter-select').then(
      (module) => module.SeverityFilterSelect,
    ),
  {
    // The select code is loaded after the page, so it does not add to the first load.
    ssr: false,
    loading: () => <ScanFindingsSelectSkeleton />,
  },
);

// 24px is the smallest target size allowed by WCAG 2.2.
const removeFilterClassName =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset';

export function ScanFindingsFilters({
  filters,
  filtersActive,
  searchInputRef,
  severityOptions,
  optionsPending,
  optionsFailed,
  onRetryOptions,
}: {
  filters: FindingFilters;
  filtersActive: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  severityOptions: string[];
  optionsPending: boolean;
  optionsFailed: boolean;
  onRetryOptions: () => void;
}) {
  const {
    search,
    severityFilter,
    searchInput,
    setSearchInput,
    writeFindingListQuery,
    clearAllFilters,
  } = filters;

  let severityControl = (
    <SeverityFilterSelect
      value={severityFilter}
      options={severityOptions}
      onValueChange={(value) => {
        writeFindingListQuery({ severity: severityFilterFromParam(value), page: 1 }, 'replace');
      }}
    />
  );
  if (optionsPending) {
    severityControl = <ScanFindingsSelectSkeleton />;
  } else if (optionsFailed) {
    severityControl = (
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <p className="text-sm text-destructive" role="alert">
          Unable to load severity filters.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onRetryOptions}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative block w-full sm:max-w-sm">
          <span className="sr-only" title="Search problems">
            Search problems
          </span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchInputRef}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search problems..."
            className="pl-8"
          />
        </label>
        {severityControl}
        {filtersActive ? (
          <Button type="button" variant="ghost" size="sm" onClick={clearAllFilters}>
            Clear All
          </Button>
        ) : null}
      </div>

      {filtersActive ? (
        <div role="group" aria-label="Active filters" className="flex flex-wrap items-center gap-2">
          {search.trim() ? (
            <Badge variant="outline" className="h-6.5 max-w-full gap-1 py-0 pr-0">
              <span className="truncate">Search: {search.trim()}</span>
              <button
                type="button"
                className={removeFilterClassName}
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
            <Badge variant="outline" className="h-6.5 gap-1 py-0 pr-0">
              <span>Severity: {severityFilter}</span>
              <button
                type="button"
                className={removeFilterClassName}
                aria-label={`Remove severity filter ${severityFilter}`}
                onClick={() =>
                  writeFindingListQuery({ severity: 'All Severity', page: 1 }, 'replace')
                }
              >
                <XIcon aria-hidden="true" className="size-3" />
              </button>
            </Badge>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
