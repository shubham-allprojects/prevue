import {
  affectedUrls,
  groupedClassification,
  groupedSeverity,
  type FindingGroup,
} from './finding-grouping.js';
import { buildFindingFixHint, type FindingFixHint } from './finding-fix-hints.js';
import type { FindingResponse, FindingSummaryResponse } from './findings-response.service.js';

export type FindingOccurrenceView = {
  id: string;
  title: string;
  affectedUrl: string | null;
  reproductionSteps: string[];
  actualBehavior: string;
  evidence: FindingResponse['evidence'];
};

export type GroupedFindingSummary = FindingSummaryResponse & {
  groupKey: string;
  occurrenceCount: number;
  affectedUrls: string[];
  occurrenceIds: string[];
};

export type GroupedFindingResponse = FindingResponse & {
  groupKey: string;
  occurrenceCount: number;
  affectedUrls: string[];
  occurrenceIds: string[];
  occurrences: FindingOccurrenceView[];
  fixHint: FindingFixHint;
};

export function toGroupedSummary(
  group: FindingGroup<FindingSummaryResponse>,
): GroupedFindingSummary {
  const urls = affectedUrls(group.occurrences);
  return {
    ...group.primary,
    severity: groupedSeverity(group.occurrences),
    classification: groupedClassification(group.occurrences),
    affectedUrl: urls[0] ?? group.primary.affectedUrl,
    groupKey: group.key,
    occurrenceCount: group.occurrences.length,
    affectedUrls: urls,
    occurrenceIds: group.occurrences.map((item) => item.id),
  };
}

export function toGroupedResponse(group: FindingGroup<FindingResponse>): GroupedFindingResponse {
  const urls = affectedUrls(group.occurrences);
  const evidence = uniqueEvidence(group.occurrences.flatMap((item) => item.evidence));
  const primary = {
    ...group.primary,
    severity: groupedSeverity(group.occurrences),
    classification: groupedClassification(group.occurrences),
    affectedUrl: urls[0] ?? group.primary.affectedUrl,
    evidence,
    evidenceNotes: uniqueStrings(group.occurrences.flatMap((item) => item.evidenceNotes)),
  };
  return {
    ...primary,
    groupKey: group.key,
    occurrenceCount: group.occurrences.length,
    affectedUrls: urls,
    occurrenceIds: group.occurrences.map((item) => item.id),
    occurrences: group.occurrences.map((item) => ({
      id: item.id,
      title: item.title,
      affectedUrl: item.affectedUrl,
      reproductionSteps: item.reproductionSteps,
      actualBehavior: item.actualBehavior,
      evidence: item.evidence,
    })),
    fixHint: buildFindingFixHint(primary),
  };
}

function uniqueEvidence(items: FindingResponse['evidence']): FindingResponse['evidence'] {
  const seen = new Set<string>();
  const unique: FindingResponse['evidence'] = [];
  for (const item of items) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    unique.push(item);
  }
  return unique;
}

function uniqueStrings(items: string[]): string[] {
  return [...new Set(items.filter((item) => item.length > 0))];
}
