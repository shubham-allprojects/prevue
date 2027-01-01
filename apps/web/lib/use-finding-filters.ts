import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { severityFilterFromParam, type SeverityFilter } from '@/lib/finding-list-query';
import { readPageParam } from '@/lib/navigation-context';

export type FindingFilters = ReturnType<typeof useFindingFilters>;

// The search, severity and page live in the URL. Typing updates it after a short pause.
export function useFindingFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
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
      const params = new URLSearchParams(
        liveSearch.startsWith('?') ? liveSearch.slice(1) : liveSearch,
      );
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

  return {
    search,
    severityFilter,
    page,
    searchInput,
    setSearchInput,
    writeFindingListQuery,
    clearAllFilters,
  };
}
