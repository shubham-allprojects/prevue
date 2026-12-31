import { LIST_PAGE_SIZE } from '@/components/ui/list-pagination';

export type ListSkeletonLayout = {
  rowCount?: number;
  showPagination?: boolean;
};

export function layoutFromTotal(
  total: number | undefined,
  page: number,
  pageSize = LIST_PAGE_SIZE,
): ListSkeletonLayout {
  if (total === undefined || !Number.isFinite(total) || total < 0) {
    return {};
  }

  const currentPage = Math.max(1, page);
  const remaining = Math.max(0, total - (currentPage - 1) * pageSize);
  const rowCount = Math.min(pageSize, remaining);

  return {
    rowCount,
    showPagination: total > 0 && rowCount > 0,
  };
}

export function visibleSkeletonRows(layout: ListSkeletonLayout): number {
  if (layout.rowCount === undefined) {
    return 1;
  }
  return Math.max(0, layout.rowCount);
}
