export type EvidencePayload = {
  type: string;
  relativePath: string;
  payload: Record<string, unknown> | null;
};

export type FindingHandoff = {
  description: string;
  affectedUrl: string | null;
  expectedBehavior: string;
  actualBehavior: string;
  probableRootCause: string;
  suggestedFix: string | null;
  reproductionSteps: string[];
};

const EXPECTED_BY_CHECK: Record<string, string> = {
  'page.unreachable': 'The route should load in the browser.',
  'page.http_error': 'The route should return a successful HTTP response.',
  'page.error': 'The page should load without an uncaught page error.',
  'console.error': 'The page should load without console errors.',
  'network.request_failed': 'Browser network requests for the route should complete successfully.',
  'link.visible_navigation': 'A visible link should navigate to a reachable destination.',
  'button.interaction': 'A visible enabled button should respond to interaction.',
  'button.visible_enabled': 'Interactive buttons should be visible and enabled when presented.',
  'form.required_validation': 'Required form fields should block submission until they are valid.',
  'input.interaction': 'Visible inputs should accept interaction.',
  'element.untested': 'Discovered interactive elements should be exercised by the scan.',
  'api.unreachable': 'The API endpoint should be reachable.',
  'api.timeout': 'The API endpoint should respond before the configured timeout.',
  'api.invalid_json': 'The API endpoint should return valid JSON when JSON is expected.',
  'api.missing_required_field':
    'The API response should include required fields from the recorded contract.',
  'api.unexpected_status':
    'The API endpoint should return a successful status for the recorded request.',
  'api.response_too_large': 'The API response should stay within the configured size limit.',
  'api.mutating_skipped':
    'Mutating API operations should be reviewed separately; the scan skipped them.',
  'api.blocked_destination': 'The API request should stay on an authorized destination.',
  'flow.ui_success_api_failed':
    'A successful UI action should be matched by a successful API request.',
  'flow.ui_action_api_failed': 'A UI action should not be followed by a failed API request.',
  'flow.persistence_failed': 'A persistence action should store the submitted data.',
  'flow.api_success_ui_unchanged':
    'A successful API response should produce a corresponding UI change.',
  'flow.incomplete_interaction': 'The recorded interaction should complete.',
  'flow.correlated_failures': 'Related UI and API checks should succeed together.',
};

const SUGGESTED_FIX_BY_CHECK: Record<string, string> = {
  'page.unreachable':
    'Suggestion: restore routing or server availability for the recorded URL, then re-scan.',
  'page.http_error':
    'Suggestion: make the recorded route return a successful response or present an intentional handled error.',
  'page.error': 'Suggestion: fix the uncaught page error recorded during navigation.',
  'console.error':
    'Suggestion: fix the recorded console error and the request or script that produced it.',
  'network.request_failed':
    'Suggestion: restore the failed request or handle the failure in the UI.',
  'link.visible_navigation': 'Suggestion: correct the link target or the destination route.',
  'button.interaction': 'Suggestion: make the recorded button respond to interaction.',
  'form.required_validation':
    'Suggestion: enforce required-field validation before the form submits.',
  'input.interaction': 'Suggestion: make the recorded input accept interaction.',
  'api.unreachable': 'Suggestion: restore the recorded API endpoint.',
  'api.timeout':
    'Suggestion: reduce API latency or raise the timeout only after confirming the endpoint is healthy.',
  'api.invalid_json': 'Suggestion: return valid JSON from the recorded API endpoint.',
  'api.missing_required_field':
    'Suggestion: include the missing required field in the API response.',
  'api.unexpected_status':
    'Suggestion: correct the API handler so the recorded request returns the expected status.',
  'api.response_too_large':
    'Suggestion: reduce the recorded API response size or page the payload.',
  'flow.ui_success_api_failed':
    'Suggestion: align the UI success path with the failing API request recorded in the evidence.',
  'flow.ui_action_api_failed':
    'Suggestion: fix the failed API request that followed the recorded UI action.',
  'flow.persistence_failed':
    'Suggestion: persist the submitted data and confirm it after the recorded action.',
  'flow.api_success_ui_unchanged':
    'Suggestion: update the UI after the successful API response recorded in the evidence.',
  'flow.incomplete_interaction': 'Suggestion: complete the recorded interaction path and re-scan.',
};

export function findingAffectedUrl(
  fingerprint: string,
  discoveredUrl: string | null = null,
): string | null {
  const { target } = splitFingerprint(fingerprint);
  return affectedUrlFrom(target, [], discoveredUrl);
}

export function splitFingerprint(fingerprint: string): { checkId: string; target: string } {
  const separator = fingerprint.indexOf(':');
  if (separator < 0) {
    return { checkId: fingerprint, target: '' };
  }
  return {
    checkId: fingerprint.slice(0, separator),
    target: fingerprint.slice(separator + 1),
  };
}

export function buildFindingHandoff(input: {
  fingerprint: string;
  title: string;
  classification: string;
  rootCause: string | null;
  evidenceNotes: string[];
  assumptions?: string[];
  reproductionSteps: string[];
  evidence: EvidencePayload[];
  discoveredUrl?: string | null;
}): FindingHandoff {
  const { checkId, target } = splitFingerprint(input.fingerprint);
  const affectedUrl = affectedUrlFrom(target, input.evidence, input.discoveredUrl ?? null);
  if (checkId.startsWith('ai.')) {
    return aiFindingHandoff(input, affectedUrl);
  }
  const actualBehavior = actualBehaviorFrom(checkId, target, input.classification, input.evidence);
  const expectedBehavior = expectedBehaviorFor(checkId, input.classification);
  const probableRootCause =
    input.rootCause ??
    (input.evidenceNotes[0]
      ? `Probable cause based on recorded evidence: ${input.evidenceNotes[0]}`
      : `No stored evidence was available to explain ${checkId} on ${target}.`);

  return {
    description: descriptionFrom(
      input.title,
      input.classification,
      input.evidenceNotes,
      actualBehavior,
    ),
    affectedUrl,
    expectedBehavior,
    actualBehavior,
    probableRootCause,
    suggestedFix: suggestedFixFor(checkId, input.classification),
    reproductionSteps: reproductionStepsFrom({
      checkId,
      target,
      affectedUrl,
      existingSteps: input.reproductionSteps,
      evidence: input.evidence,
    }),
  };
}

function aiFindingHandoff(
  input: {
    title: string;
    classification: string;
    rootCause: string | null;
    evidenceNotes: string[];
    assumptions?: string[];
    reproductionSteps: string[];
  },
  affectedUrl: string | null,
): FindingHandoff {
  const stored = [...(input.assumptions ?? []), ...input.evidenceNotes];
  const expectedBehavior =
    prefixedValue(stored, 'expected:') ??
    'The application should complete the explored workflow without the observed failure.';
  const actualBehavior =
    prefixedValue(stored, 'actual:') ??
    input.rootCause ??
    input.evidenceNotes[0] ??
    'The exploratory scan recorded unexpected application behaviour.';
  const suggestedFix = prefixedValue(stored, 'fix:');
  return {
    description:
      input.classification === 'potential_issue'
        ? `${input.title} This needs manual verification. Recorded fact: ${actualBehavior}`
        : `${input.title} Recorded fact: ${actualBehavior}`,
    affectedUrl,
    expectedBehavior,
    actualBehavior,
    probableRootCause: input.rootCause ?? actualBehavior,
    suggestedFix: suggestedFix
      ? `Suggestion: ${suggestedFix.replace(/^Suggestion:\s*/i, '')}`
      : null,
    reproductionSteps:
      input.reproductionSteps.length > 0
        ? input.reproductionSteps
        : affectedUrl
          ? [`Open ${affectedUrl}`, 'Repeat the recorded exploratory steps.']
          : ['Repeat the recorded exploratory steps.'],
  };
}

function prefixedValue(values: string[], prefix: string): string | null {
  const match = values.find((value) => value.toLowerCase().startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : null;
}

function descriptionFrom(
  title: string,
  classification: string,
  evidenceNotes: string[],
  actualBehavior: string,
): string {
  const fact = evidenceNotes[0] ?? actualBehavior;
  if (classification === 'untested_area') {
    return `${title} This area was not executed. Recorded fact: ${fact}`;
  }
  return `${title} Recorded fact: ${fact}`;
}

function expectedBehaviorFor(checkId: string, classification: string): string {
  if (classification === 'untested_area') {
    return 'The scan should execute this check, or the report should keep it marked as untested.';
  }
  if (EXPECTED_BY_CHECK[checkId]) {
    return EXPECTED_BY_CHECK[checkId];
  }
  if (checkId.startsWith('a11y.')) {
    return 'The recorded element should satisfy the automated accessibility rule.';
  }
  if (checkId.startsWith('perf.')) {
    return 'The recorded performance measurement should stay within the configured threshold.';
  }
  if (checkId.startsWith('sec.')) {
    return 'The recorded security configuration check should pass.';
  }
  return `The ${checkId} check should pass for the recorded target.`;
}

function suggestedFixFor(checkId: string, classification: string): string | null {
  if (classification === 'untested_area') {
    return 'Suggestion: re-run the scan after making the untested target reachable, or treat the area as unverified.';
  }
  if (SUGGESTED_FIX_BY_CHECK[checkId]) {
    return SUGGESTED_FIX_BY_CHECK[checkId];
  }
  if (checkId.startsWith('a11y.')) {
    return 'Suggestion: correct the recorded accessibility violation on the affected element.';
  }
  if (checkId.startsWith('perf.')) {
    return 'Suggestion: investigate the recorded performance measurement against the configured threshold.';
  }
  if (checkId.startsWith('sec.')) {
    return 'Suggestion: correct the recorded security configuration finding and re-scan.';
  }
  return null;
}

function actualBehaviorFrom(
  checkId: string,
  target: string,
  classification: string,
  evidence: EvidencePayload[],
): string {
  const observations = evidence
    .filter((item) => item.type === 'correlation')
    .map((item) => item.payload?.observation)
    .filter((value): value is string => typeof value === 'string');
  if (observations.length > 0) {
    return observations.join(' ');
  }

  const facts: string[] = [];

  for (const item of evidence) {
    const payload = item.payload;
    if (item.type === 'console' && payload !== null && Array.isArray(payload.errors)) {
      const errors = payload.errors.filter((error): error is string => typeof error === 'string');
      if (errors.length > 0) {
        facts.push(`Console errors: ${errors.join('; ')}`);
      }
    }
    if ((item.type === 'network' || item.type === 'api_exchange') && payload !== null) {
      const method = typeof payload.method === 'string' ? payload.method : 'REQUEST';
      const url = typeof payload.url === 'string' ? payload.url : target;
      const status = typeof payload.status === 'number' ? ` HTTP ${payload.status}` : '';
      const failure = payload.failed === true ? ' failed' : '';
      facts.push(`${method} ${url}${status}${failure}`);
    }
    if (
      item.type === 'snapshot' &&
      payload !== null &&
      typeof payload.afterText === 'string' &&
      payload.afterText.length > 0
    ) {
      facts.push(`Page text after the recorded action: ${payload.afterText}`);
    }
    if (item.type === 'correlation' && payload !== null && Array.isArray(payload.steps)) {
      const steps = payload.steps.filter((step): step is string => typeof step === 'string');
      if (steps.length > 0) {
        facts.push(steps.join(' '));
      }
    }
    if (item.type === 'screenshot') {
      facts.push(`Screenshot stored at ${item.relativePath}`);
    }
  }

  if (facts.length === 0) {
    if (classification === 'untested_area') {
      return `The ${checkId} check was not executed for ${target}. No additional recorded observation was available.`;
    }
    return `The ${checkId} check did not pass for ${target}. No additional recorded observation was available.`;
  }
  return facts.join(' ');
}

function affectedUrlFrom(
  target: string,
  evidence: EvidencePayload[],
  discoveredUrl: string | null,
): string | null {
  const targetUrl = target.match(/https?:\/\/[^\s#]+/);
  if (targetUrl?.[0]) {
    return targetUrl[0];
  }
  if (
    discoveredUrl !== null &&
    (discoveredUrl.startsWith('http://') || discoveredUrl.startsWith('https://'))
  ) {
    return discoveredUrl;
  }

  for (const item of evidence) {
    const payload = item.payload;
    if (payload === null) {
      continue;
    }
    for (const key of ['routeUrl', 'pageUrl', 'url'] as const) {
      const value = payload[key];
      if (
        typeof value === 'string' &&
        (value.startsWith('http://') || value.startsWith('https://'))
      ) {
        return value;
      }
    }
  }

  const httpMatch = target.match(/https?:\/\/\S+/);
  return httpMatch?.[0] ?? null;
}

function reproductionStepsFrom(input: {
  checkId: string;
  target: string;
  affectedUrl: string | null;
  existingSteps: string[];
  evidence: EvidencePayload[];
}): string[] {
  const correlation = input.evidence.find((item) => item.type === 'correlation');
  if (
    correlation?.payload !== null &&
    correlation?.payload !== undefined &&
    Array.isArray(correlation.payload.steps)
  ) {
    const steps = correlation.payload.steps.filter(
      (step): step is string => typeof step === 'string',
    );
    if (steps.length > 0) {
      return steps;
    }
  }

  const steps: string[] = [];
  if (input.affectedUrl) {
    steps.push(`Open ${input.affectedUrl}`);
  } else if (input.target.startsWith('http')) {
    steps.push(`Open ${input.target.split('#')[0]}`);
  }

  const consoleEvidence = input.evidence.find((item) => item.type === 'console');
  if (
    consoleEvidence?.payload !== null &&
    consoleEvidence?.payload !== undefined &&
    Array.isArray(consoleEvidence.payload.errors)
  ) {
    const errors = consoleEvidence.payload.errors.filter(
      (error): error is string => typeof error === 'string',
    );
    if (errors[0]) {
      steps.push(`Observe the recorded console error: ${errors[0]}`);
    }
  }

  const requestEvidence = input.evidence.find(
    (item) => item.type === 'network' || item.type === 'api_exchange',
  );
  if (requestEvidence?.payload !== null && requestEvidence?.payload !== undefined) {
    const method =
      typeof requestEvidence.payload.method === 'string'
        ? requestEvidence.payload.method
        : 'REQUEST';
    const url =
      typeof requestEvidence.payload.url === 'string' ? requestEvidence.payload.url : input.target;
    const status =
      typeof requestEvidence.payload.status === 'number'
        ? ` HTTP ${requestEvidence.payload.status}`
        : '';
    steps.push(`Observe ${method} ${url}${status}`);
  }

  if (steps.length === 0 && input.existingSteps.length > 0) {
    return input.existingSteps;
  }

  steps.push(`Review the stored evidence for ${input.checkId} on ${input.target}.`);
  return steps;
}
