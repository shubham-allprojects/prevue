'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

// The first and last page, the current page and its neighbours. A null marks skipped pages.
function visiblePages(page: number, pageCount: number): Array<number | null> {
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount])]
    .filter((item) => item >= 1 && item <= pageCount)
    .sort((a, b) => a - b);
  return pages.flatMap((item, index) => {
    const previous = pages[index - 1];
    return previous !== undefined && item - previous > 1 ? [null, item] : [item];
  });
}

export function ListPagination({
  page,
  pageCount,
  rangeStart,
  rangeEnd,
  total,
  noun,
  summary,
  showPageNumbers = false,
  onPageChange,
}: {
  page: number;
  pageCount: number;
  rangeStart: number;
  rangeEnd: number;
  total: number;
  noun: string;
  summary?: string;
  showPageNumbers?: boolean;
  onPageChange: (page: number) => void;
}) {
  if (total === 0) {
    return null;
  }

  const atFirstPage = page <= 1;
  const atLastPage = page >= pageCount;

  return (
    <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <p>{summary ?? `Showing ${rangeStart}-${rangeEnd} of ${total} ${noun}`}</p>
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
        {showPageNumbers ? (
          <div className="flex flex-wrap items-center justify-center gap-1">
            {visiblePages(page, pageCount).map((item, index) =>
              item === null ? (
                <span key={`gap-${index}`} aria-hidden="true">
                  …
                </span>
              ) : (
                <Button
                  key={item}
                  type="button"
                  variant={item === page ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-label={`Page ${item}`}
                  aria-current={item === page ? 'page' : undefined}
                  onClick={() => {
                    if (item !== page) {
                      onPageChange(item);
                    }
                  }}
                >
                  {item}
                </Button>
              ),
            )}
          </div>
        ) : null}
        <p
          className={showPageNumbers ? 'sr-only' : 'min-w-20 text-center text-foreground'}
          aria-live="polite"
        >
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
