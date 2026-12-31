import type { Prisma } from '../generated/prisma/client.js';

export const FINDING_SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'informational'] as const;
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
): Prisma.FindingWhereInput | undefined {
  if (needles.length === 0) {
    return undefined;
  }

  const clauses: Prisma.FindingWhereInput[] = [];
  for (const needle of needles) {
    clauses.push({ title: { contains: needle } });
    clauses.push({ fingerprint: { contains: needle } });
  }
  for (const elementId of matchingElementIds) {
    clauses.push({ fingerprint: { contains: elementId } });
  }

  return { OR: clauses };
}
