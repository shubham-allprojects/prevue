import { FINDING_SEVERITY_ORDER } from './findings-list-query.js';
import { findingGroupKey, type GroupableFinding } from './finding-signature.js';

export type FindingGroup<T extends GroupableFinding> = {
  key: string;
  primary: T;
  occurrences: T[];
};

const SEVERITY_RANK = new Map(FINDING_SEVERITY_ORDER.map((severity, index) => [severity, index]));
const CLASSIFICATION_RANK: Record<string, number> = {
  confirmed_defect: 0,
  potential_issue: 1,
  untested_area: 2,
};

export function groupFindings<T extends GroupableFinding>(findings: T[]): Array<FindingGroup<T>> {
  const buckets = new Map<string, T[]>();
  for (const finding of findings) {
    const key = findingGroupKey(finding);
    const current = buckets.get(key) ?? [];
    current.push(finding);
    buckets.set(key, current);
  }

  return [...buckets.entries()]
    .map(([key, occurrences]) => {
      const ordered = [...occurrences].sort(compareOccurrenceOrder);
      return { key, primary: pickPrimary(ordered), occurrences: ordered };
    })
    .sort((left, right) => compareOccurrenceOrder(left.primary, right.primary));
}

export function groupedSeverity(occurrences: Array<{ severity: string }>): string {
  return occurrences.reduce((highest, item) =>
    severityRank(item.severity) < severityRank(highest.severity) ? item : highest,
  ).severity;
}

export function groupedClassification(occurrences: Array<{ classification: string }>): string {
  return occurrences.reduce((best, item) =>
    classificationRank(item.classification) < classificationRank(best.classification) ? item : best,
  ).classification;
}

export function affectedUrls(occurrences: Array<{ affectedUrl?: string | null }>): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const occurrence of occurrences) {
    const url = occurrence.affectedUrl;
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function pickPrimary<T extends GroupableFinding>(occurrences: T[]): T {
  const primary = [...occurrences].sort(comparePrimary)[0];
  if (primary === undefined) {
    throw new Error('A finding group cannot be empty.');
  }
  return primary;
}

function comparePrimary<T extends GroupableFinding>(left: T, right: T): number {
  const severity = severityRank(left.severity) - severityRank(right.severity);
  if (severity !== 0) {
    return severity;
  }
  const classification =
    classificationRank(left.classification) - classificationRank(right.classification);
  if (classification !== 0) {
    return classification;
  }
  return compareOccurrenceOrder(left, right);
}

function compareOccurrenceOrder<T extends GroupableFinding>(left: T, right: T): number {
  const created = timestamp(left.createdAt) - timestamp(right.createdAt);
  if (created !== 0) {
    return created;
  }
  return left.id.localeCompare(right.id);
}

function severityRank(severity: string): number {
  return SEVERITY_RANK.get(severity as (typeof FINDING_SEVERITY_ORDER)[number]) ?? 99;
}

function classificationRank(classification: string): number {
  return CLASSIFICATION_RANK[classification] ?? 99;
}

function timestamp(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}
