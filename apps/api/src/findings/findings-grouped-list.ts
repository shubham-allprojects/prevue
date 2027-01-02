import type { PaginatedResult } from '../common/pagination.js';
import { FINDING_SEVERITY_ORDER } from './findings-list-query.js';
import { groupedSeverity } from './finding-grouping.js';
import type { ListFindingsDto } from './dto/list-findings.dto.js';

export function filterFindingGroups<
  T extends { id: string; severity: string; occurrences?: Array<{ id: string }> },
>(
  groups: Array<{ key: string; primary: T; occurrences: T[] }>,
  matchedIds: Set<string>,
  severity: string | undefined,
) {
  return groups.filter((group) => {
    if (!group.occurrences.some((item) => matchedIds.has(item.id))) {
      return false;
    }
    if (severity && groupedSeverity(group.occurrences) !== severity) {
      return false;
    }
    return true;
  });
}

export function pageFindingGroups<T>(
  items: T[],
  page: number,
  limit: number,
  query: ListFindingsDto,
): PaginatedResult<T> {
  const sorted = sortFindingGroups(items, query);
  const start = (page - 1) * limit;
  return {
    items: sorted.slice(start, start + limit),
    page,
    limit,
    total: sorted.length,
  };
}

function sortFindingGroups<T>(items: T[], query: ListFindingsDto): T[] {
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  return [...items].sort((left, right) => {
    const a = left as Record<string, unknown>;
    const b = right as Record<string, unknown>;
    if (query.sortBy === 'severity') {
      return (
        (FINDING_SEVERITY_ORDER.indexOf(
          String(a.severity) as (typeof FINDING_SEVERITY_ORDER)[number],
        ) -
          FINDING_SEVERITY_ORDER.indexOf(
            String(b.severity) as (typeof FINDING_SEVERITY_ORDER)[number],
          )) *
        direction
      );
    }
    if (
      query.sortBy === 'title' ||
      query.sortBy === 'status' ||
      query.sortBy === 'classification'
    ) {
      return String(a[query.sortBy]).localeCompare(String(b[query.sortBy])) * direction;
    }
    return (Date.parse(String(a.createdAt)) - Date.parse(String(b.createdAt))) * direction;
  });
}
