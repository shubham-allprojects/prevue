'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const LIST_PAGE_SIZE = 10;

export function paginate<T>(items: T[], page: number, pageSize = LIST_PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const start = (currentPage - 1) * pageSize;
  const rows = items.slice(start, start + pageSize);
  return {
    pageCount,
    currentPage,
    rows,
    rangeStart: items.length === 0 ? 0 : start + 1,
    rangeEnd: start + rows.length,
  };
}

export function ListPagination({
  page,
  pageCount,
  rangeStart,
  rangeEnd,
  total,
  noun,
  summary,
  onPageChange,
}: {
  page: number;
  pageCount: number;
  rangeStart: number;
  rangeEnd: number;
  total: number;
  noun: string;
  summary?: string;
  onPageChange: (page: number) => void;
}) {
  if (total === 0) {
    return null;
  }

  const atFirstPage = page <= 1;
  const atLastPage = page >= pageCount;

  return (
    <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <p>
        {summary ?? `Showing ${rangeStart}-${rangeEnd} of ${total} ${noun}`}
      </p>
      <div className="flex items-center justify-between gap-2 sm:justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Previous page"
          disabled={atFirstPage}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          <ChevronLeftIcon />
          Previous
        </Button>
        <p className="min-w-20 text-center text-foreground" aria-live="polite">
          Page {page} of {pageCount}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Next page"
          disabled={atLastPage}
          onClick={() => onPageChange(Math.min(pageCount, page + 1))}
        >
          Next
          <ChevronRightIcon />
        </Button>
      </div>
    </div>
  );
}
