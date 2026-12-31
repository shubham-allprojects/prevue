export type TestOutcomeDraft = 'pass' | 'fail' | 'error' | 'skipped' | 'potential_issue' | 'untested';
export type FindingClassification = 'confirmed_defect' | 'potential_issue';

export type NetworkObservation = {
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
  contentType: string | null;
  resourceType?: string | null;
  source?: string;
  pageUrl?: string | null;
  failed?: boolean;
  failureText?: string | null;
  body?: string | null;
};

export type InteractionObservation = {
  kind: 'page' | 'interaction';
  routeUrl: string;
  action: string;
  elementId?: string | null;
  elementName?: string | null;
  role?: string | null;
  beforeUrl: string;
  afterUrl: string;
  beforeText: string;
  afterText: string;
  uiUnchanged: boolean;
  requests: NetworkObservation[];
  screenshotPath?: string | null;
  consoleErrors: string[];
};

export type ApiExchangeObservation = {
  method?: string;
  url?: string;
  status?: number | null;
  body?: string | null;
  error?: string | null;
};

export type ApiResultObservation = {
  checkId: string;
  target: string;
  outcome: string;
};

export type EvidenceRef = {
  relativePath: string;
  type: string;
  url?: string | null;
  routeUrl?: string | null;
};

export type CorrelationInput = {
  interactions: InteractionObservation[];
  network: NetworkObservation[];
  apiExchanges: ApiExchangeObservation[];
  apiResults: ApiResultObservation[];
  evidence: EvidenceRef[];
};

export type CorrelationCheck = {
  checkId: string;
  target: string;
  outcome: TestOutcomeDraft;
};

export type CorrelationFinding = {
  fingerprint: string;
  checkId: string;
  target: string;
  classification: FindingClassification;
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  steps: string[];
  relatedEvidencePaths: string[];
  payload: Record<string, unknown>;
};

export type CorrelationOutput = {
  checks: CorrelationCheck[];
  findings: CorrelationFinding[];
};

const SUCCESS_PATTERN = /\b(successfully|success|saved|submitted|created|updated|recorded|complete)\b/i;
const ERROR_PATTERN = /\b(error|failed|failure|unable to|could not|invalid)\b/i;
const PERSIST_NAME_PATTERN = /\b(save|submit|create|update|add|store|persist|upload)\b/i;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const API_FAILURE_CHECKS = new Set([
  'api.unexpected_status',
  'api.invalid_json',
  'api.missing_required_field',
  'api.timeout',
  'api.unreachable',
  'api.blocked_destination',
  'api.response_too_large',
]);

export function hasSuccessIndicator(text: string): boolean {
  return SUCCESS_PATTERN.test(text);
}

export function hasErrorIndicator(text: string): boolean {
  return ERROR_PATTERN.test(text);
}

export function isPersistAction(interaction: InteractionObservation): boolean {
  if (interaction.requests.some((request) => MUTATING_METHODS.has(request.method.toUpperCase()))) {
    return true;
  }
  return PERSIST_NAME_PATTERN.test(`${interaction.elementName ?? ''} ${interaction.action}`);
}

export function isApiLikeRequest(request: NetworkObservation): boolean {
  const contentType = request.contentType ?? '';
  return (
    request.resourceType === 'fetch' ||
    request.resourceType === 'xhr' ||
    request.url.includes('/api/') ||
    contentType.includes('application/json') ||
    contentType.includes('application/problem+json') ||
    MUTATING_METHODS.has(request.method.toUpperCase())
  );
}

export function correlate(input: CorrelationInput): CorrelationOutput {
  const checks = new Map<string, CorrelationCheck>();
  const findings = new Map<string, CorrelationFinding>();
  const interactions = input.interactions.length > 0 ? input.interactions : fallbackInteractions(input.network);

  if (interactions.length === 0) {
    return {
      checks: [
        {
          checkId: 'flow.ui_action_api_failed',
          target: 'scan',
          outcome: 'untested',
        },
      ],
      findings: [],
    };
  }

  for (const interaction of interactions) {
    correlateInteraction(interaction, input, checks, findings);
  }

  return {
    checks: [...checks.values()],
    findings: [...findings.values()],
  };
}

function correlateInteraction(
  interaction: InteractionObservation,
  input: CorrelationInput,
  checks: Map<string, CorrelationCheck>,
  findings: Map<string, CorrelationFinding>,
): void {
  const target = interactionTarget(interaction);
  const requests = uniqueApiRequests(resolveRequests(interaction, input.network));
  const persistAction = isPersistAction(interaction);
  const uiSuccess = hasSuccessIndicator(interaction.afterText);
  const uiError = hasErrorIndicator(interaction.afterText);
  const steps = reproducibleSteps(interaction, requests);

  if (requests.length === 0) {
    recordCheck(checks, 'flow.ui_action_api_failed', target, 'untested');
    recordCheck(checks, 'flow.ui_success_api_failed', target, 'untested');
    recordCheck(checks, 'flow.api_success_ui_unchanged', target, 'untested');
    if (persistAction) {
      recordCheck(checks, 'flow.persistence_failed', target, 'untested');
      if (uiSuccess) {
        const finding = buildFinding({
          checkId: 'flow.incomplete_interaction',
          target,
          classification: 'potential_issue',
          severity: 'medium',
          title: 'Frontend reported success for a persistence action with no observed API request.',
          steps,
          interaction,
          requests,
          input,
          extra: { persistAction, uiSuccess, reason: 'success_without_api' },
        });
        findings.set(finding.fingerprint, finding);
        recordCheck(checks, 'flow.incomplete_interaction', target, 'potential_issue');
      } else {
        recordCheck(checks, 'flow.incomplete_interaction', target, 'potential_issue');
      }
    } else {
      recordCheck(checks, 'flow.persistence_failed', target, 'untested');
      recordCheck(checks, 'flow.incomplete_interaction', target, 'untested');
    }
    return;
  }

  let anyApiFailed = false;
  let anyApiPassed = false;
  let persistFailed = false;
  let persistObserved = false;

  for (const request of requests) {
    const failed = requestFailed(request, input);
    const mutating = MUTATING_METHODS.has(request.method.toUpperCase());
    if (mutating) {
      persistObserved = true;
    }
    if (failed) {
      anyApiFailed = true;
      if (mutating) {
        persistFailed = true;
      }
    } else if (request.status !== null && request.status < 400) {
      anyApiPassed = true;
    }
  }

  if (anyApiFailed) {
    recordCheck(checks, 'flow.ui_action_api_failed', target, 'fail');
    const finding = buildFinding({
      checkId: 'flow.ui_action_api_failed',
      target,
      classification: 'confirmed_defect',
      severity: 'high',
      title: 'A browser action triggered a failed API operation.',
      steps,
      interaction,
      requests,
      input,
      extra: { persistAction, uiSuccess, uiError },
    });
    findings.set(finding.fingerprint, finding);

    if (uiSuccess) {
      recordCheck(checks, 'flow.ui_success_api_failed', target, 'fail');
      const falseSuccess = buildFinding({
        checkId: 'flow.ui_success_api_failed',
        target,
        classification: 'confirmed_defect',
        severity: 'critical',
        title: 'The frontend reported success while the corresponding API operation failed.',
        steps,
        interaction,
        requests,
        input,
        extra: { persistAction, uiSuccess, uiError },
      });
      findings.set(falseSuccess.fingerprint, falseSuccess);
    } else {
      recordCheck(checks, 'flow.ui_success_api_failed', target, 'pass');
    }
  } else {
    recordCheck(checks, 'flow.ui_action_api_failed', target, 'pass');
    recordCheck(checks, 'flow.ui_success_api_failed', target, uiSuccess ? 'pass' : 'pass');
  }

  if (anyApiPassed && interaction.uiUnchanged && interaction.kind === 'interaction') {
    recordCheck(checks, 'flow.api_success_ui_unchanged', target, 'potential_issue');
    const unchanged = buildFinding({
      checkId: 'flow.api_success_ui_unchanged',
      target,
      classification: 'potential_issue',
      severity: 'medium',
      title: 'An API operation succeeded without an observable frontend update.',
      steps,
      interaction,
      requests,
      input,
      extra: { persistAction, uiSuccess, uiError },
    });
    findings.set(unchanged.fingerprint, unchanged);
  } else if (anyApiPassed) {
    recordCheck(checks, 'flow.api_success_ui_unchanged', target, 'pass');
  } else {
    recordCheck(checks, 'flow.api_success_ui_unchanged', target, 'untested');
  }

  if (persistAction && persistObserved && persistFailed) {
    recordCheck(checks, 'flow.persistence_failed', target, 'fail');
    const persistence = buildFinding({
      checkId: 'flow.persistence_failed',
      target,
      classification: 'confirmed_defect',
      severity: 'high',
      title: 'A persistence request failed according to captured response and browser evidence.',
      steps,
      interaction,
      requests,
      input,
      extra: {
        persistAction,
        persistObserved,
        persistFailed,
        uiSuccess,
        uiError,
        persistenceEvidence: 'mutating_request_and_browser_state',
      },
    });
    findings.set(persistence.fingerprint, persistence);
  } else if (persistAction && persistObserved && !persistFailed) {
    recordCheck(checks, 'flow.persistence_failed', target, 'pass');
  } else if (persistAction && !persistObserved) {
    recordCheck(checks, 'flow.persistence_failed', target, 'untested');
    recordCheck(checks, 'flow.incomplete_interaction', target, 'potential_issue');
  } else {
    recordCheck(checks, 'flow.persistence_failed', target, 'untested');
  }

  const correlated =
    interaction.consoleErrors.length > 0 &&
    requests.some((request) => requestFailed(request, input)) &&
    requests.some((request) => isApiLikeRequest(request));
  if (correlated) {
    recordCheck(checks, 'flow.correlated_failures', target, 'fail');
  } else if (interaction.consoleErrors.length > 0 || anyApiFailed) {
    recordCheck(checks, 'flow.correlated_failures', target, 'pass');
  } else {
    recordCheck(checks, 'flow.correlated_failures', target, 'pass');
  }

  if (!persistAction || (persistObserved && persistFailed === false)) {
    if (checks.get(checkKey('flow.incomplete_interaction', target)) === undefined) {
      recordCheck(checks, 'flow.incomplete_interaction', target, persistAction ? 'pass' : 'untested');
    }
  }
}

function requestFailed(request: NetworkObservation, input: CorrelationInput): boolean {
  if (request.failed === true || (request.status !== null && request.status >= 400)) {
    return true;
  }
  if (request.status === null) {
    return false;
  }
  const target = `${request.method} ${request.url}`;
  return input.apiResults.some(
    (result) =>
      API_FAILURE_CHECKS.has(result.checkId) &&
      result.outcome === 'fail' &&
      (result.target === target || result.target.includes(request.url)),
  );
}

function resolveRequests(
  interaction: InteractionObservation,
  network: NetworkObservation[],
): NetworkObservation[] {
  if (interaction.requests.length > 0) {
    return interaction.requests.filter(isApiLikeRequest);
  }
  return network.filter(
    (request) => isApiLikeRequest(request) && (request.pageUrl === interaction.routeUrl || request.pageUrl == null),
  );
}

function uniqueApiRequests(requests: NetworkObservation[]): NetworkObservation[] {
  const unique = new Map<string, NetworkObservation>();
  for (const request of requests) {
    const key = `${request.method.toUpperCase()} ${request.url}`;
    const current = unique.get(key);
    if (current === undefined || (current.status === null && request.status !== null) || request.failed === true) {
      unique.set(key, request);
    }
  }
  return [...unique.values()];
}

function fallbackInteractions(network: NetworkObservation[]): InteractionObservation[] {
  const byPage = new Map<string, NetworkObservation[]>();
  for (const request of network.filter(isApiLikeRequest)) {
    const pageUrl = request.pageUrl ?? request.url;
    const list = byPage.get(pageUrl) ?? [];
    list.push(request);
    byPage.set(pageUrl, list);
  }
  return [...byPage.entries()].map(([routeUrl, requests]) => ({
    kind: 'page',
    routeUrl,
    action: 'navigate',
    beforeUrl: routeUrl,
    afterUrl: routeUrl,
    beforeText: '',
    afterText: '',
    uiUnchanged: true,
    requests,
    consoleErrors: [],
  }));
}

function interactionTarget(interaction: InteractionObservation): string {
  if (interaction.elementId) {
    return `${interaction.routeUrl}#${interaction.elementId}`;
  }
  return interaction.routeUrl;
}

function reproducibleSteps(interaction: InteractionObservation, requests: NetworkObservation[]): string[] {
  const steps = [`Open ${interaction.routeUrl}`];
  if (interaction.kind === 'interaction') {
    steps.push(`${interaction.action} ${interaction.elementName ?? interaction.elementId ?? 'control'}`);
  }
  for (const request of requests) {
    steps.push(
      `Observe ${request.method.toUpperCase()} ${request.url} -> ${request.failed ? 'failed' : String(request.status ?? 'unknown')}`,
    );
  }
  if (interaction.afterText.trim() !== '') {
    steps.push(`Observe frontend text: ${interaction.afterText.slice(0, 180)}`);
  }
  return steps;
}

function buildFinding(args: {
  checkId: string;
  target: string;
  classification: FindingClassification;
  severity: CorrelationFinding['severity'];
  title: string;
  steps: string[];
  interaction: InteractionObservation;
  requests: NetworkObservation[];
  input: CorrelationInput;
  extra: Record<string, unknown>;
}): CorrelationFinding {
  const fingerprint = `${args.checkId}:${args.target}`;
  return {
    fingerprint,
    checkId: args.checkId,
    target: args.target,
    classification: args.classification,
    severity: args.severity,
    title: args.title,
    steps: args.steps,
    relatedEvidencePaths: relatedEvidencePaths(args.interaction, args.requests, args.input.evidence),
    payload: {
      checkId: args.checkId,
      target: args.target,
      classification: args.classification,
      steps: args.steps,
      interaction: args.interaction,
      requests: args.requests,
      consoleErrors: args.interaction.consoleErrors,
      ...args.extra,
    },
  };
}

function relatedEvidencePaths(
  interaction: InteractionObservation,
  requests: NetworkObservation[],
  evidence: EvidenceRef[],
): string[] {
  const urls = new Set(requests.map((request) => request.url));
  const paths = new Set<string>();
  if (interaction.screenshotPath) {
    paths.add(interaction.screenshotPath);
  }
  for (const item of evidence) {
    if (item.routeUrl === interaction.routeUrl || item.routeUrl === interaction.afterUrl) {
      paths.add(item.relativePath);
    }
    if (item.url && urls.has(item.url)) {
      paths.add(item.relativePath);
    }
  }
  return [...paths];
}

function recordCheck(
  checks: Map<string, CorrelationCheck>,
  checkId: string,
  target: string,
  outcome: TestOutcomeDraft,
): void {
  const key = checkKey(checkId, target);
  const existing = checks.get(key);
  if (existing === undefined || rank(outcome) > rank(existing.outcome)) {
    checks.set(key, { checkId, target, outcome });
  }
}

function checkKey(checkId: string, target: string): string {
  return `${checkId}::${target}`;
}

function rank(outcome: TestOutcomeDraft): number {
  switch (outcome) {
    case 'fail':
      return 5;
    case 'error':
      return 4;
    case 'potential_issue':
      return 3;
    case 'pass':
      return 2;
    case 'untested':
      return 1;
    default:
      return 0;
  }
}
