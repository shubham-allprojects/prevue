export type TestOutcomeDraft =
  'pass' | 'fail' | 'error' | 'skipped' | 'potential_issue' | 'untested';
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
  uiChanges?: string[];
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

const SUCCESS_PATTERN =
  /\b(successfully|success|saved|submitted|created|updated|recorded|complete)\b/i;
const ERROR_PATTERN = /\b(error|failed|failure|unable to|could not|invalid)\b/i;
const PERSIST_NAME_PATTERN = /\b(save|submit|create|update|add|store|persist|upload)\b/i;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Actions that ask for data to be shown. Refreshing may correctly change nothing.
const LOAD_NAME_PATTERN = /\b(load|show|view|fetch|search|find|list|browse)\b/i;
const APPEARANCE_NAME_PATTERN = /\b(theme|dark|light|appearance|colou?r)\b/i;
const TELEMETRY_HOST_PATTERN =
  /(^|\.)(google-analytics\.com|googletagmanager\.com|segment\.(io|com)|sentry\.io|mixpanel\.com|amplitude\.com|hotjar\.(io|com)|posthog\.com|clarity\.ms)$/i;
const TELEMETRY_PATH_PATTERN = /\/(analytics|telemetry|beacon)(\/|$)/i;
const DISPLAYED_KEYS = new Set(['name', 'title', 'label', 'description', 'content', 'text']);
// Defects in the response itself. Other API checks describe Prevue's own request and not the one the page sent.
const API_RESPONSE_CHECKS = new Set(['api.invalid_json', 'api.missing_required_field']);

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
  const interactions =
    input.interactions.length > 0 ? input.interactions : fallbackInteractions(input.network);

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
  const messages = newLines(interaction);
  const uiSuccess = messages.some((line) => hasSuccessIndicator(line) && !hasErrorIndicator(line));
  const uiError = messages.some(hasErrorIndicator);
  const steps = reproducibleSteps(interaction, requests);

  if (requests.length === 0) {
    recordCheck(checks, 'flow.ui_action_api_failed', target, 'untested');
    recordCheck(checks, 'flow.ui_success_api_failed', target, 'untested');
    recordCheck(checks, 'flow.api_success_ui_unchanged', target, 'untested');
    if (persistAction) {
      recordCheck(checks, 'flow.persistence_failed', target, 'untested');
      // Saving in the browser needs no API request.
      if (uiSuccess && !interaction.uiChanges?.includes('browser storage changed')) {
        const finding = buildFinding({
          checkId: 'flow.incomplete_interaction',
          target,
          classification: 'potential_issue',
          severity: 'medium',
          title: 'Frontend reported success for a persistence action with no observed API request.',
          observation: `After ${describeAction(interaction)}, the page showed "${messages.find(hasSuccessIndicator) ?? ''}" but sent no API request.`,
          steps,
          interaction,
          requests,
          input,
          extra: { persistAction, uiSuccess, reason: 'success_without_api' },
        });
        findings.set(finding.fingerprint, finding);
        recordCheck(checks, 'flow.incomplete_interaction', target, 'potential_issue');
      } else {
        recordCheck(checks, 'flow.incomplete_interaction', target, 'untested');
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

  const failures = requests
    .filter((request) => requestFailed(request, input))
    .map(describeRequest)
    .join('; ');
  if (anyApiFailed) {
    recordCheck(checks, 'flow.ui_action_api_failed', target, 'fail');
    const finding = buildFinding({
      checkId: 'flow.ui_action_api_failed',
      target,
      classification: 'confirmed_defect',
      severity: 'high',
      title: 'A browser action triggered a failed API operation.',
      observation: `After ${describeAction(interaction)}: ${failures}.`,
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
        observation: `After ${describeAction(interaction)}, the page showed "${messages.find(hasSuccessIndicator) ?? ''}" although this failed: ${failures}.`,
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
    recordCheck(checks, 'flow.ui_success_api_failed', target, 'pass');
  }

  const missingUpdate = missingUiUpdate(interaction, requests, input);
  if (missingUpdate !== null) {
    recordCheck(checks, 'flow.api_success_ui_unchanged', target, 'potential_issue');
    const unchanged = buildFinding({
      checkId: 'flow.api_success_ui_unchanged',
      target,
      classification: 'potential_issue',
      severity: 'medium',
      title: 'An API operation succeeded without an observable frontend update.',
      observation: missingUpdate,
      steps,
      interaction,
      requests,
      input,
      extra: { persistAction, uiSuccess, uiError },
    });
    findings.set(unchanged.fingerprint, unchanged);
  } else if (anyApiPassed && !interaction.uiUnchanged) {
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
      observation: `After ${describeAction(interaction)}, the data was not saved: ${failures}.`,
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
    recordCheck(checks, 'flow.incomplete_interaction', target, 'untested');
  } else {
    recordCheck(checks, 'flow.persistence_failed', target, 'untested');
  }

  const correlated =
    interaction.consoleErrors.length > 0 &&
    requests.some((request) => requestFailed(request, input)) &&
    requests.some((request) => isApiLikeRequest(request));
  if (correlated) {
    recordCheck(checks, 'flow.correlated_failures', target, 'fail');
    const correlatedFailure = buildFinding({
      checkId: 'flow.correlated_failures',
      target,
      classification: 'confirmed_defect',
      severity: 'medium',
      title: 'A failed API operation and browser console errors occurred together.',
      observation: `After ${describeAction(interaction)}: ${failures}. Console errors: ${interaction.consoleErrors.slice(0, 5).join('; ')}`,
      steps,
      interaction,
      requests,
      input,
      extra: { persistAction, uiSuccess, uiError },
    });
    findings.set(correlatedFailure.fingerprint, correlatedFailure);
  } else {
    recordCheck(checks, 'flow.correlated_failures', target, 'pass');
  }

  if (!persistAction || (persistObserved && persistFailed === false)) {
    if (checks.get(checkKey('flow.incomplete_interaction', target)) === undefined) {
      recordCheck(
        checks,
        'flow.incomplete_interaction',
        target,
        persistAction ? 'pass' : 'untested',
      );
    }
  }
}

function requestFailed(request: NetworkObservation, input: CorrelationInput): boolean {
  if (
    request.failed === true &&
    /ERR_ABORTED|NS_BINDING_ABORTED|NS_ERROR_ABORT|Load request cancelled|cancelled|canceled/i.test(
      request.failureText ?? '',
    )
  ) {
    return false;
  }
  if (request.failed === true || (request.status !== null && request.status >= 400)) {
    return true;
  }
  if (request.status === null) {
    return false;
  }
  const target = `${request.method} ${request.url}`;
  return input.apiResults.some(
    (result) =>
      API_RESPONSE_CHECKS.has(result.checkId) &&
      result.outcome === 'fail' &&
      (result.target === target || result.target === request.url),
  );
}

function resolveRequests(
  interaction: InteractionObservation,
  network: NetworkObservation[],
): NetworkObservation[] {
  // Requests from loading the page say nothing about a button that sent none.
  if (interaction.kind === 'interaction' || interaction.requests.length > 0) {
    return interaction.requests.filter(
      (request) => isApiLikeRequest(request) && !isTelemetry(request),
    );
  }
  return network.filter(
    (request) =>
      isApiLikeRequest(request) &&
      (request.pageUrl === interaction.routeUrl || request.pageUrl == null),
  );
}

function isTelemetry(request: NetworkObservation): boolean {
  const url = URL.parse(request.url);
  return (
    request.resourceType === 'ping' ||
    (url !== null && TELEMETRY_HOST_PATTERN.test(url.hostname)) ||
    (url !== null &&
      MUTATING_METHODS.has(request.method.toUpperCase()) &&
      TELEMETRY_PATH_PATTERN.test(url.pathname))
  );
}

function newLines(interaction: InteractionObservation): string[] {
  if (interaction.kind !== 'interaction') {
    return [];
  }
  const before = new Set(textLines(interaction.beforeText));
  return textLines(interaction.afterText).filter((line) => !before.has(line));
}

function textLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// Describes the missing update, or returns null unless the action clearly should have changed the page.
function missingUiUpdate(
  interaction: InteractionObservation,
  requests: NetworkObservation[],
  input: CorrelationInput,
): string | null {
  const name = `${interaction.elementName ?? ''} ${interaction.action}`;
  if (
    interaction.kind !== 'interaction' ||
    !interaction.uiUnchanged ||
    interaction.beforeText !== interaction.afterText ||
    APPEARANCE_NAME_PATTERN.test(name) ||
    requests.some((request) => requestFailed(request, input))
  ) {
    return null;
  }

  const succeeded = requests.filter((request) => request.status !== null && request.status < 400);
  const saved = succeeded.find((request) => MUTATING_METHODS.has(request.method.toUpperCase()));
  if (saved !== undefined) {
    return PERSIST_NAME_PATTERN.test(name)
      ? `After ${describeAction(interaction)}, ${describeRequest(saved)}, but the page showed no confirmation or other change.`
      : null;
  }
  if (!LOAD_NAME_PATTERN.test(name)) {
    return null;
  }
  const pageText = interaction.afterText.toLowerCase();
  for (const request of succeeded) {
    const values = displayedValues(request.body);
    if (values.length > 0 && !values.some((value) => pageText.includes(value.toLowerCase()))) {
      return `After ${describeAction(interaction)}, ${describeRequest(request)} with "${values[0]}", but the page did not change or show that data.`;
    }
  }
  return null;
}

// Values a page would normally show. A body that is cut off or not JSON gives none.
function displayedValues(body: string | null | undefined): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body ?? '');
  } catch {
    return [];
  }
  const values: string[] = [];
  const visit = (value: unknown, key: string): void => {
    if (typeof value === 'string') {
      if (
        DISPLAYED_KEYS.has(key.toLowerCase()) &&
        value.trim().length >= 3 &&
        !value.includes('[REDACTED')
      ) {
        values.push(value.trim());
      }
    } else if (value !== null && typeof value === 'object') {
      for (const [childKey, child] of Object.entries(value)) {
        visit(child, childKey);
      }
    }
  };
  visit(parsed, '');
  return values;
}

function describeAction(interaction: InteractionObservation): string {
  if (interaction.kind === 'page') {
    return `opening ${interaction.routeUrl}`;
  }
  const verb = interaction.action === 'submit' ? 'submitting' : 'clicking';
  return `${verb} ${interaction.elementName ? `"${interaction.elementName}"` : `the unnamed ${interaction.role ?? 'control'}`}`;
}

function describeRequest(request: NetworkObservation): string {
  const result =
    request.status === null
      ? `failed${request.failureText ? ` (${request.failureText})` : ''}`
      : `returned HTTP ${request.status}${request.status < 400 && request.failed !== true ? '' : ' (failed)'}`;
  return `${request.method.toUpperCase()} ${request.url} ${result}`;
}

function uniqueApiRequests(requests: NetworkObservation[]): NetworkObservation[] {
  const unique = new Map<string, NetworkObservation>();
  for (const request of requests) {
    const key = `${request.method.toUpperCase()} ${request.url}`;
    const current = unique.get(key);
    if (
      current === undefined ||
      (current.status === null && request.status !== null) ||
      request.failed === true
    ) {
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

function reproducibleSteps(
  interaction: InteractionObservation,
  requests: NetworkObservation[],
): string[] {
  const steps = [`Open ${interaction.routeUrl}`];
  if (interaction.kind === 'interaction') {
    const verb = interaction.action === 'submit' ? 'Submit' : 'Click';
    steps.push(
      `${verb} ${interaction.elementName ? `"${interaction.elementName}"` : `the unnamed ${interaction.role ?? 'control'}`}`,
    );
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
  observation: string;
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
    relatedEvidencePaths: relatedEvidencePaths(
      args.interaction,
      args.requests,
      args.input.evidence,
    ),
    payload: {
      checkId: args.checkId,
      target: args.target,
      classification: args.classification,
      observation: args.observation,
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
    // Requests are matched by address below, and a snapshot belongs to one control.
    const ownSnapshot =
      item.type === 'snapshot' &&
      item.relativePath.includes(`snapshot-${interaction.kind}-${interaction.elementId ?? ''}`);
    if (
      (ownSnapshot || item.type === 'console' || item.type === 'screenshot') &&
      (item.routeUrl === interaction.routeUrl || item.routeUrl === interaction.afterUrl)
    ) {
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
