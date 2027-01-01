import type { Prisma } from '../generated/prisma/client.js';

export const FINDING_SEVERITY_ORDER = [
  'critical',
  'high',
  'medium',
  'low',
  'informational',
] as const;
export const FINDING_STATUS_ORDER = ['open', 'reopened', 'resolved'] as const;
export const FINDING_MODULE_ORDER = [
  'browser',
  'api',
  'cross_layer',
  'accessibility',
  'performance',
  'security',
  'ai',
] as const;

export function normalizeFindingSearch(value: string | undefined): string {
  return value?.trim() ?? '';
}

export function findingSearchNeedles(query: string): string[] {
  const needle = normalizeFindingSearch(query).toLowerCase();
  if (needle.length === 0) {
    return [];
  }

  const hyphenated = needle.replaceAll(/\s+/g, '-');
  return hyphenated !== needle ? [needle, hyphenated] : [needle];
}

export function sortKnownValues(values: Iterable<string>, order: readonly string[]): string[] {
  const present = new Set(values);
  return order.filter((value) => present.has(value));
}

export function findingSearchWhere(
  needles: string[],
  matchingElementIds: string[],
  matchingFindingIds: string[] = [],
): Prisma.FindingWhereInput | undefined {
  if (needles.length === 0) {
    return undefined;
  }

  const clauses: Prisma.FindingWhereInput[] = [];
  const indexedNeedles = needles.filter((needle) => needle.length >= 3);
  const shortNeedles = needles.filter((needle) => needle.length < 3);
  if (indexedNeedles.length > 0 && matchingFindingIds.length > 0) {
    clauses.push({ id: { in: matchingFindingIds } });
  } else {
    for (const needle of indexedNeedles) {
      clauses.push({ title: { contains: needle } });
      clauses.push({ fingerprint: { contains: needle } });
    }
  }
  for (const needle of shortNeedles) {
    clauses.push({ title: { contains: needle } });
    clauses.push({ fingerprint: { contains: needle } });
  }
  for (const elementId of matchingElementIds) {
    clauses.push({ fingerprint: { contains: elementId } });
  }

  return clauses.length === 0 ? undefined : { OR: clauses };
}

export function findingFtsMatch(needles: string[]): string | null {
  const searchable = needles.filter((needle) => needle.length >= 3);
  if (searchable.length === 0) {
    return null;
  }
  return searchable.map((needle) => `"${needle.replaceAll('"', '""')}"`).join(' OR ');
}
