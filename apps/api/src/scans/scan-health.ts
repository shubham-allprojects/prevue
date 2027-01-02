import { compactFailureReason } from './scan-failure.js';

export type ScanHealthState = 'looks_good' | 'issues_found' | 'critical_issues_found';

export type ScanHealthSummary = {
  available: boolean;
  state: ScanHealthState | null;
  label: string | null;
  explanation: string;
  problemCount: number;
  occurrenceCount: number;
  criticalCount: number;
};

const LABELS: Record<ScanHealthState, string> = {
  looks_good: 'Looks Good',
  issues_found: 'Issues Found',
  critical_issues_found: 'Critical Issues Found',
};

export function assessScanHealth(input: {
  status: string;
  failureReason: string | null;
  groups: Array<{
    severity: string;
    classification: string;
    occurrenceCount: number;
  }>;
}): ScanHealthSummary {
  if (input.status !== 'completed') {
    return unavailableHealth(input.status, input.failureReason);
  }

  const actionable = input.groups.filter(isActionableGroup);
  const occurrenceCount = actionable.reduce((total, group) => total + group.occurrenceCount, 0);
  const criticalCount = actionable.filter((group) => group.severity === 'critical').length;
  const problemCount = actionable.length;

  if (criticalCount > 0) {
    return completedHealth({
      state: 'critical_issues_found',
      problemCount,
      occurrenceCount,
      criticalCount,
      explanation: `This completed scan recorded ${countLabel(criticalCount, 'critical problem')} across ${countLabel(occurrenceCount, 'occurrence')}. This is not a claim that every defect was found.`,
    });
  }
  if (problemCount > 0) {
    return completedHealth({
      state: 'issues_found',
      problemCount,
      occurrenceCount,
      criticalCount,
      explanation: `This completed scan recorded ${countLabel(problemCount, 'problem')} across ${countLabel(occurrenceCount, 'occurrence')} and no critical issues. This does not mean the application is free of bugs.`,
    });
  }
  return completedHealth({
    state: 'looks_good',
    problemCount: 0,
    occurrenceCount: 0,
    criticalCount: 0,
    explanation:
      'This completed scan recorded no actionable problems. Untested areas are not treated as passed, and this does not mean the application is free of bugs.',
  });
}

export function isActionableGroup(group: { classification: string; severity: string }): boolean {
  return group.classification !== 'untested_area' && group.severity !== 'informational';
}

function countLabel(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

function completedHealth(input: {
  state: ScanHealthState;
  problemCount: number;
  occurrenceCount: number;
  criticalCount: number;
  explanation: string;
}): ScanHealthSummary {
  return {
    available: true,
    state: input.state,
    label: LABELS[input.state],
    explanation: input.explanation,
    problemCount: input.problemCount,
    occurrenceCount: input.occurrenceCount,
    criticalCount: input.criticalCount,
  };
}

function shortFailureReason(failureReason: string | null): string | null {
  if (!failureReason) {
    return null;
  }
  const firstLine = failureReason.split(/\r?\n/, 1)[0]?.trim() ?? '';
  if (firstLine.length === 0) {
    return null;
  }
  return compactFailureReason(firstLine);
}

function unavailableHealth(status: string, failureReason: string | null): ScanHealthSummary {
  if (status === 'failed') {
    const reason = shortFailureReason(failureReason);
    return {
      available: false,
      state: null,
      label: null,
      explanation: reason
        ? `Scan health is unavailable because the scan failed: ${reason}`
        : 'Scan health is unavailable because the scan failed before it completed.',
      problemCount: 0,
      occurrenceCount: 0,
      criticalCount: 0,
    };
  }
  if (status === 'cancelled') {
    return {
      available: false,
      state: null,
      label: null,
      explanation: 'Scan health is unavailable because the scan was cancelled before it completed.',
      problemCount: 0,
      occurrenceCount: 0,
      criticalCount: 0,
    };
  }
  return {
    available: false,
    state: null,
    label: null,
    explanation: 'Scan health is available only after a scan completes.',
    problemCount: 0,
    occurrenceCount: 0,
    criticalCount: 0,
  };
}
