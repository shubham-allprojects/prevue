'use client';

import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { LIST_PAGE_SIZE } from '@/lib/list-page-size';
import { Spinner } from '@/components/ui/spinner';
import type { RecycledScanSummary } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { useIsClient } from '@/lib/use-is-client';

function isRestorable(scan: RecycledScanSummary): boolean {
  if (scan.restorable === false) {
    return false;
  }
  return new Date(scan.purgeAfter).getTime() > Date.now();
}

export function RecycleBinList({
  scans,
  total,
  page,
  pageCount,
  rowsStart,
  updating,
  restorePending,
  restoringScanId,
  onRestore,
  onPageChange,
}: {
  scans: RecycledScanSummary[];
  total: number;
  page: number;
  pageCount: number;
  rowsStart: number;
  updating: boolean;
  restorePending: boolean;
  restoringScanId?: string;
  onRestore: (scanId: string) => void;
  onPageChange: (page: number) => void;
}) {
  const datesReady = useIsClient();

  return (
    <article
      className="overflow-hidden rounded-xl border border-border bg-surface"
      aria-busy={updating || undefined}
    >
      <ul className="divide-y divide-border">
        {scans.map((scan) => {
          const url = scan.applicationUrl ?? 'Scanned application';
          const restorable = isRestorable(scan);
          return (
            <li
              key={scan.id}
              className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={url}>
                  {url}
                </p>
                <p className="w-full text-sm text-muted-foreground">
                  {datesReady
                    ? formatDateTime(scan.finishedAt ?? scan.startedAt ?? scan.createdAt)
                    : '—'}
                  {datesReady ? ` · Removed ${formatDateTime(scan.deletedAt)}` : ''}
                  {datesReady ? ` · Expires ${formatDateTime(scan.purgeAfter)}` : ''}
                </p>
                {!restorable ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    This scan has expired and can no longer be restored.
                  </p>
                ) : null}
              </div>
              {restorable ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={restorePending}
                  aria-label={
                    datesReady
                      ? `Restore ${url}, removed ${formatDateTime(scan.deletedAt)}`
                      : `Restore ${url}`
                  }
                  onClick={() => onRestore(scan.id)}
                >
                  {restorePending && restoringScanId === scan.id ? <Spinner /> : null}
                  {restorePending && restoringScanId === scan.id ? 'Restoring…' : 'Restore'}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {total > LIST_PAGE_SIZE ? (
        <ListPagination
          page={page}
          pageCount={pageCount}
          rangeStart={rowsStart + 1}
          rangeEnd={rowsStart + scans.length}
          total={total}
          noun="recycled scans"
          showPageNumbers
          onPageChange={onPageChange}
        />
      ) : (
        <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
          {total} recycled {total === 1 ? 'scan' : 'scans'}
        </p>
      )}
    </article>
  );
}
