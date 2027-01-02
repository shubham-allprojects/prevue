export type FindingClass = 'confirmed_defect' | 'potential_issue' | 'untested_area';
export type FindingSeverityValue = 'critical' | 'high' | 'medium' | 'low' | 'informational';
export type ComparisonValue = 'introduced' | 'persistent' | 'resolved';
export type FindingStatusValue = 'open' | 'resolved' | 'reopened';

export type EvidenceFact = {
  type: string;
  relativePath: string;
  summary: string;
};

export type RootCause = {
  summary: string;
  evidence: string[];
  assumptions: string[];
};

const CRITICAL_CHECKS = new Set(['flow.ui_success_api_failed', 'api.blocked_destination']);

const HIGH_CHECKS = new Set([
  'page.unreachable',
  'api.unreachable',
  'api.invalid_json',
  'api.missing_required_field',
  'flow.ui_action_api_failed',
  'flow.persistence_failed',
]);

const MEDIUM_CHECKS = new Set([
  'page.http_error',
  'console.error',
  'page.error',
  'network.request_failed',
  'link.visible_navigation',
  'api.timeout',
  'api.unexpected_status',
  'api.response_too_large',
  'flow.api_success_ui_unchanged',
  'flow.incomplete_interaction',
  'flow.correlated_failures',
  'ui.overflow',
  'ui.broken_image',
  'ui.clipped_text',
  'ui.overlap',
  'ui.hidden_content',
  'ui.loading_stuck',
  'ui.responsive',
  'nav.redirect_loop',
  'nav.back_forward',
  'runtime.hydration',
  'runtime.unhandled_rejection',
  'form.invalid_value',
  'button.runtime_error',
  'network.slow_request',
  'a11y.keyboard',
  'a11y.focus_visible',
  'a11y.dialog_focus',
  'a11y.unnamed_control',
  'widget.tab',
  'widget.switch',
  'widget.popup',
  'form.correction',
  'ui.covered',
  'ui.offscreen',
  'perf.long_task',
  'perf.load',
  'perf.slow_resource',
  'perf.browser_difference',
]);

const SECURITY_CRITICAL_CHECKS = new Set(['sec.sensitive.private_key']);
const SECURITY_HIGH_CHECKS = new Set([
  'sec.cookie.httponly_missing',
  'sec.cookie.secure_missing',
  'sec.cookie.samesite_none_insecure',
  'sec.mixed_content',
  'sec.sensitive.credential',
  'sec.redirect.insecure',
  'sec.redirect.open',
  'sec.tls.protocol',
  'sec.tls.expired',
  'sec.tls.hostname',
  'sec.dependency.vulnerable',
]);
const SECURITY_MEDIUM_CHECKS = new Set([
  'sec.headers.csp_missing',
  'sec.headers.csp_unsafe',
  'sec.headers.hsts_missing',
  'sec.headers.frame_missing',
  'sec.cookie.samesite_missing',
  'sec.tls.untrusted',
  'sec.dependency.manifest_exposed',
]);

export function classifyOutcome(outcome: string, existingClassification?: string): FindingClass {
  if (
    existingClassification === 'confirmed_defect' ||
    existingClassification === 'potential_issue'
  ) {
    return existingClassification;
  }
  if (existingClassification === 'untested_area') {
    return 'untested_area';
  }
  if (outcome === 'fail' || outcome === 'error') {
    return 'confirmed_defect';
  }
  if (outcome === 'potential_issue') {
    return 'potential_issue';
  }
  return 'untested_area';
}

export function classifySeverity(
  checkId: string,
  classification: FindingClass,
  evidenceText = '',
): FindingSeverityValue {
  if (classification === 'untested_area') {
    return 'informational';
  }
  if (checkId.startsWith('perf.')) {
    if (/\bseverity high\b/i.test(evidenceText) || /\b"severity":"high"\b/i.test(evidenceText)) {
      return 'high';
    }
    if (
      /\bseverity medium\b/i.test(evidenceText) ||
      /\b"severity":"medium"\b/i.test(evidenceText)
    ) {
      return 'medium';
    }
    return classification === 'potential_issue' ? 'medium' : 'low';
  }
  if (checkId.startsWith('sec.')) {
    if (SECURITY_CRITICAL_CHECKS.has(checkId)) {
      return 'critical';
    }
    if (SECURITY_HIGH_CHECKS.has(checkId)) {
      return 'high';
    }
    if (SECURITY_MEDIUM_CHECKS.has(checkId)) {
      return 'medium';
    }
    return 'low';
  }
  if (checkId.startsWith('a11y.')) {
    if (/\bcritical\b/i.test(evidenceText)) {
      return 'critical';
    }
    if (/\bserious\b/i.test(evidenceText) || /\bhigh\b/i.test(evidenceText)) {
      return 'high';
    }
    if (/\bmoderate\b/i.test(evidenceText) || /\bmedium\b/i.test(evidenceText)) {
      return 'medium';
    }
    if (/\bminor\b/i.test(evidenceText) || /\blow\b/i.test(evidenceText)) {
      return 'low';
    }
    return classification === 'potential_issue' ? 'medium' : 'low';
  }
  if (classification === 'potential_issue') {
    return MEDIUM_CHECKS.has(checkId) || HIGH_CHECKS.has(checkId) ? 'medium' : 'low';
  }
  if (CRITICAL_CHECKS.has(checkId)) {
    return 'critical';
  }
  if (checkId === 'api.unexpected_status' && /\b5\d\d\b/.test(evidenceText)) {
    return 'high';
  }
  if (HIGH_CHECKS.has(checkId)) {
    return 'high';
  }
  if (MEDIUM_CHECKS.has(checkId)) {
    return 'medium';
  }
  return 'low';
}

export function moduleForCheck(
  checkId: string,
): 'browser' | 'api' | 'cross_layer' | 'accessibility' | 'performance' | 'security' {
  if (checkId.startsWith('api.')) {
    return 'api';
  }
  if (checkId.startsWith('flow.')) {
    return 'cross_layer';
  }
  if (checkId.startsWith('a11y.')) {
    return 'accessibility';
  }
  if (checkId.startsWith('perf.')) {
    return 'performance';
  }
  if (checkId.startsWith('sec.')) {
    return 'security';
  }
  if (checkId.startsWith('widget.') || checkId.startsWith('form.') || checkId.startsWith('ui.')) {
    return 'browser';
  }
  return 'browser';
}

export function fingerprintFor(checkId: string, target: string): string {
  return `${checkId}:${target}`;
}

export function buildRootCause(input: {
  checkId: string;
  target: string;
  classification: FindingClass;
  title: string;
  evidence: EvidenceFact[];
}): RootCause {
  const evidence = input.evidence.map((item) => item.summary).filter((item) => item.length > 0);
  const assumptions = [
    'This explanation uses only stored scan evidence. Target database state was not inspected.',
  ];
  if (input.checkId.startsWith('a11y.')) {
    assumptions.push('Automated accessibility checks do not establish complete WCAG compliance.');
  }
  if (input.checkId.startsWith('perf.')) {
    assumptions.push(
      'These values are laboratory measurements from Lighthouse, Chrome DevTools Protocol, or the browser Performance API. They are not real-user performance.',
    );
  }
  if (input.checkId.startsWith('sec.')) {
    assumptions.push(
      'Security checks are non-destructive observations of the authorized target. Secrets are redacted and exploitation was not attempted.',
    );
  }

  if (evidence.length === 0) {
    return {
      summary: `No stored evidence was available to explain ${input.checkId} on ${input.target}.`,
      evidence: [],
      assumptions,
    };
  }

  const summary = rootCauseSummary(input.checkId, input.target, input.classification, evidence);
  return { summary, evidence, assumptions };
}

export function buildReproductionSteps(input: {
  checkId: string;
  target: string;
  routeUrl?: string | null;
  existingSteps?: string[];
}): string[] {
  if (input.existingSteps !== undefined && input.existingSteps.length > 0) {
    return input.existingSteps;
  }

  const steps: string[] = [];
  if (input.routeUrl) {
    steps.push(`Open ${input.routeUrl}`);
  } else if (input.target.startsWith('http')) {
    steps.push(`Open ${input.target.split('#')[0]}`);
  }
  steps.push(`Run check ${input.checkId} against ${input.target}`);
  steps.push('Review the attached screenshots, logs, and recorded requests.');
  return steps;
}

export function compareFingerprints(
  current: string[],
  baseline: Array<{ fingerprint: string; status: string }>,
): {
  introduced: string[];
  persistent: string[];
  resolved: string[];
  reopened: string[];
} {
  const currentSet = new Set(current);
  const baselineByFingerprint = new Map(baseline.map((item) => [item.fingerprint, item]));
  const introduced: string[] = [];
  const persistent: string[] = [];
  const reopened: string[] = [];
  const resolved: string[] = [];

  for (const fingerprint of currentSet) {
    const previous = baselineByFingerprint.get(fingerprint);
    if (previous === undefined) {
      introduced.push(fingerprint);
      continue;
    }
    if (previous.status === 'resolved') {
      reopened.push(fingerprint);
      continue;
    }
    persistent.push(fingerprint);
  }

  for (const previous of baseline) {
    if (!currentSet.has(previous.fingerprint) && previous.status !== 'resolved') {
      resolved.push(previous.fingerprint);
    }
  }

  return { introduced, persistent, resolved, reopened };
}

export function groupByFingerprint<T extends { fingerprint: string }>(items: T[]): T[] {
  const grouped = new Map<string, T>();
  for (const item of items) {
    if (!grouped.has(item.fingerprint)) {
      grouped.set(item.fingerprint, item);
    }
  }
  return [...grouped.values()];
}

function rootCauseSummary(
  checkId: string,
  target: string,
  classification: FindingClass,
  evidence: string[],
): string {
  const first = evidence[0];
  if (classification === 'untested_area') {
    return `${checkId} on ${target} was not executed. Recorded evidence: ${first}`;
  }
  if (classification === 'potential_issue') {
    return `${checkId} on ${target} is a potential issue based on recorded evidence: ${first}`;
  }
  return `${checkId} on ${target} failed according to recorded evidence: ${first}`;
}
