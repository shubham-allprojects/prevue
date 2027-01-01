import { LIST_PAGE_SIZE } from '@/lib/list-page-size';

const SEVERITY_FILTERS = [
  'All Severity',
  'Critical',
  'High',
  'Medium',
  'Low',
  'Informational',
] as const;

export type SeverityFilter = (typeof SEVERITY_FILTERS)[number];

export function isSeverityFilter(value: string): value is SeverityFilter {
  return SEVERITY_FILTERS.some((filter) => filter === value);
}

export function severityFilterFromParam(value: string | null): SeverityFilter {
  if (!value) {
    return 'All Severity';
  }
  const labeled = `${value.charAt(0).toUpperCase()}${value.slice(1).toLowerCase()}`;
  return isSeverityFilter(labeled) ? labeled : 'All Severity';
}

export function severityQueryValue(filter: SeverityFilter): string | undefined {
  return filter === 'All Severity' ? undefined : filter.toLowerCase();
}

export function findingsListPath(options: {
  scanId: string;
  q: string;
  severity?: string;
  page: number;
}): string {
  const params = new URLSearchParams({
    scanId: options.scanId,
    view: 'summary',
    page: String(options.page),
    limit: String(LIST_PAGE_SIZE),
  });
  if (options.q.trim()) {
    params.set('q', options.q.trim());
  }
  if (options.severity) {
    params.set('severity', options.severity);
  }
  return `/findings?${params.toString()}`;
}
