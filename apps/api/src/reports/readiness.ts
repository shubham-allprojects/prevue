import { compactFailureReason } from '../scans/scan-failure.js';

export type CheckCounts = {
  total: number;
  passed: number;
  failed: number;
  potential: number;
  untested: number;
};

export type ReadinessVerdict = 'ready' | 'ready_with_warnings' | 'not_ready';

export type ReadinessAssessment = {
  verdict: ReadinessVerdict;
  blockers: string[];
  warnings: string[];
  limitations: string[];
  disclaimer: string;
};

const DISCLAIMER =
  'This Pre-QA assessment is based only on stored scan evidence. Untested areas are not treated as passed, and the result does not establish complete application correctness.';

export function emptyCheckCounts(): CheckCounts {
  return { total: 0, passed: 0, failed: 0, potential: 0, untested: 0 };
}

export function countOutcomes(outcomes: string[]): CheckCounts {
  const counts = emptyCheckCounts();
  for (const outcome of outcomes) {
    counts.total += 1;
    if (outcome === 'pass') {
      counts.passed += 1;
    } else if (outcome === 'fail' || outcome === 'error') {
      counts.failed += 1;
    } else if (outcome === 'potential_issue') {
      counts.potential += 1;
    } else {
      counts.untested += 1;
    }
  }
  return counts;
}

export function assessReadiness(input: {
  scanStatus: string;
  failureReason: string | null;
  modulesNotRun: string[];
  openFindings: Array<{ severity: string; title: string; fingerprint: string }>;
  untestedChecks: number;
  potentialChecks: number;
  findingsMissingEvidence: number;
  coverageLimited: boolean;
}): ReadinessAssessment {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const limitations: string[] = [
    DISCLAIMER,
    'Automated checks cover discovered routes and recorded interactions only.',
  ];

  if (input.scanStatus === 'failed') {
    blockers.push(
      input.failureReason === null || input.failureReason.length === 0
        ? 'The scan failed before a complete assessment could be produced.'
        : `The scan failed: ${compactFailureReason(input.failureReason)}`,
    );
  }
  if (input.scanStatus === 'cancelled') {
    blockers.push('The scan was cancelled before all testing stages finished.');
  }
  if (
    input.scanStatus !== 'completed' &&
    input.scanStatus !== 'failed' &&
    input.scanStatus !== 'cancelled'
  ) {
    blockers.push('The scan has not reached a terminal state.');
  }

  for (const moduleName of input.modulesNotRun) {
    blockers.push(`Testing module ${moduleName} did not run.`);
  }

  for (const finding of input.openFindings) {
    if (finding.severity === 'critical' || finding.severity === 'high') {
      blockers.push(`Open ${finding.severity} finding ${finding.fingerprint}: ${finding.title}`);
    } else if (
      finding.severity === 'medium' ||
      finding.severity === 'low' ||
      finding.severity === 'informational'
    ) {
      warnings.push(`Open ${finding.severity} finding ${finding.fingerprint}: ${finding.title}`);
    }
  }

  if (input.untestedChecks > 0) {
    warnings.push(`${input.untestedChecks} check(s) were untested and are not treated as passed.`);
    limitations.push('Untested checks remain outside the assessed coverage.');
  }
  if (input.potentialChecks > 0) {
    warnings.push(`${input.potentialChecks} check(s) recorded potential issues.`);
  }
  if (input.findingsMissingEvidence > 0) {
    warnings.push(`${input.findingsMissingEvidence} finding(s) have no stored evidence reference.`);
    limitations.push(
      'Findings without evidence cannot be independently reproduced from this report.',
    );
  }
  if (input.coverageLimited) {
    warnings.push('Discovery stopped at the configured page or depth limit.');
    limitations.push('Undiscovered routes were not tested.');
  }

  let verdict: ReadinessVerdict = 'ready';
  if (blockers.length > 0) {
    verdict = 'not_ready';
  } else if (warnings.length > 0) {
    verdict = 'ready_with_warnings';
  }

  return { verdict, blockers, warnings, limitations, disclaimer: DISCLAIMER };
}
