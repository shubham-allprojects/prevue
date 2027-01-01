import {
  correlate,
  hasSuccessIndicator,
  isPersistAction,
  type CorrelationInput,
  type InteractionObservation,
} from './correlation.js';

function interaction(overrides: Partial<InteractionObservation> = {}): InteractionObservation {
  return {
    kind: 'interaction',
    routeUrl: 'http://127.0.0.1/app',
    action: 'click',
    elementId: 'save',
    elementName: 'Save',
    role: 'button',
    beforeUrl: 'http://127.0.0.1/app',
    afterUrl: 'http://127.0.0.1/app',
    beforeText: 'idle',
    afterText: 'Saved successfully',
    uiUnchanged: false,
    requests: [],
    screenshotPath: 'scan/shot-save.png',
    consoleErrors: [],
    ...overrides,
  };
}

function input(overrides: Partial<CorrelationInput> = {}): CorrelationInput {
  return {
    interactions: [],
    network: [],
    apiExchanges: [],
    apiResults: [],
    evidence: [
      { relativePath: 'scan/shot-save.png', type: 'screenshot', routeUrl: 'http://127.0.0.1/app' },
    ],
    ...overrides,
  };
}

describe('cross-layer correlation', () => {
  it('passes a successful frontend and backend interaction', () => {
    const result = correlate(
      input({
        interactions: [
          interaction({
            afterText: 'Saved successfully',
            requests: [
              {
                method: 'POST',
                url: 'http://127.0.0.1/api/save',
                status: 200,
                durationMs: 12,
                contentType: 'application/json',
                resourceType: 'fetch',
                body: '{"id":1}',
              },
            ],
          }),
        ],
      }),
    );

    expect(
      result.checks.some(
        (check) => check.checkId === 'flow.ui_action_api_failed' && check.outcome === 'pass',
      ),
    ).toBe(true);
    expect(
      result.checks.some(
        (check) => check.checkId === 'flow.persistence_failed' && check.outcome === 'pass',
      ),
    ).toBe(true);
    expect(result.findings).toHaveLength(0);
  });

  it('detects a false-success UI after a failed API operation', () => {
    const result = correlate(
      input({
        interactions: [
          interaction({
            afterText: 'Saved successfully',
            requests: [
              {
                method: 'POST',
                url: 'http://127.0.0.1/api/save',
                status: 500,
                durationMs: 9,
                contentType: 'application/json',
                resourceType: 'fetch',
                body: '{"error":true}',
              },
            ],
          }),
        ],
      }),
    );

    expect(
      result.findings.some(
        (finding) =>
          finding.checkId === 'flow.ui_success_api_failed' &&
          finding.classification === 'confirmed_defect',
      ),
    ).toBe(true);
    expect(result.findings.some((finding) => finding.checkId === 'flow.persistence_failed')).toBe(
      true,
    );
  });

  it('does not claim persistence failure without persistence evidence', () => {
    const result = correlate(
      input({
        interactions: [
          interaction({
            elementName: 'Load',
            action: 'click',
            afterText: 'Loaded',
            requests: [
              {
                method: 'GET',
                url: 'http://127.0.0.1/api/fail',
                status: 500,
                durationMs: 8,
                contentType: 'application/json',
                resourceType: 'fetch',
              },
            ],
          }),
        ],
      }),
    );

    expect(
      result.checks.some(
        (check) => check.checkId === 'flow.persistence_failed' && check.outcome === 'untested',
      ),
    ).toBe(true);
    expect(result.findings.some((finding) => finding.checkId === 'flow.persistence_failed')).toBe(
      false,
    );
  });

  it('correlates console errors with network and API failures on one finding fingerprint', () => {
    const result = correlate(
      input({
        interactions: [
          interaction({
            afterText: 'Error: request failed',
            consoleErrors: ['save exploded'],
            requests: [
              {
                method: 'POST',
                url: 'http://127.0.0.1/api/save',
                status: 500,
                durationMs: 8,
                contentType: 'application/json',
                resourceType: 'fetch',
              },
            ],
          }),
        ],
        evidence: [
          {
            relativePath: 'scan/shot-save.png',
            type: 'screenshot',
            routeUrl: 'http://127.0.0.1/app',
          },
          {
            relativePath: 'scan/network-POST-api-save.json',
            type: 'network',
            url: 'http://127.0.0.1/api/save',
          },
          { relativePath: 'scan/console.json', type: 'console', routeUrl: 'http://127.0.0.1/app' },
        ],
      }),
    );

    const finding = result.findings.find((item) => item.checkId === 'flow.ui_action_api_failed');
    expect(finding?.relatedEvidencePaths).toEqual(
      expect.arrayContaining([
        'scan/shot-save.png',
        'scan/network-POST-api-save.json',
        'scan/console.json',
      ]),
    );
    expect(
      result.checks.some(
        (check) => check.checkId === 'flow.correlated_failures' && check.outcome === 'fail',
      ),
    ).toBe(true);
    const fingerprints = result.findings.map((item) => item.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });

  it('marks a persistence action without an API request as a potential incomplete interaction', () => {
    const result = correlate(
      input({
        interactions: [interaction({ afterText: 'Saved successfully', requests: [] })],
      }),
    );

    expect(
      result.checks.some(
        (check) =>
          check.checkId === 'flow.incomplete_interaction' && check.outcome === 'potential_issue',
      ),
    ).toBe(true);
    expect(result.findings.some((finding) => finding.classification === 'potential_issue')).toBe(
      true,
    );
    expect(isPersistAction(interaction())).toBe(true);
    expect(hasSuccessIndicator('Saved successfully')).toBe(true);
  });

  const getUsers = {
    method: 'GET',
    url: 'http://127.0.0.1/api/users',
    status: 200,
    durationMs: 5,
    contentType: 'application/json',
    resourceType: 'fetch',
    pageUrl: 'http://127.0.0.1/app',
    body: '[{"name":"Asha Verma"}]',
  };
  const postSave = {
    ...getUsers,
    method: 'POST',
    url: 'http://127.0.0.1/api/save',
    body: '{"id":1}',
  };
  const unchanged = { beforeText: 'idle', afterText: 'idle', uiUnchanged: true };

  it.each([
    ['page-load requests', { elementName: 'Menu', requests: [] }, [getUsers]],
    ['a theme change', { elementName: 'Toggle dark theme', requests: [getUsers] }, []],
    ['a button that does not ask for data', { elementName: 'Menu', requests: [getUsers] }, []],
    ['a refresh that returns the same data', { elementName: 'Refresh', requests: [getUsers] }, []],
    [
      'data that is already shown',
      {
        elementName: 'Load users',
        afterText: 'Asha Verma',
        beforeText: 'Asha Verma',
        requests: [getUsers],
      },
      [],
    ],
    [
      'a page change without new text',
      { elementName: 'Save', uiUnchanged: false, requests: [postSave] },
      [],
    ],
    ['a save button that sent nothing', { elementName: 'Save', requests: [] }, [getUsers]],
  ])('does not report %s', (_name, overrides, network) => {
    const result = correlate(
      input({ interactions: [interaction({ ...unchanged, ...overrides })], network }),
    );
    expect(result.findings).toEqual([]);
    expect(
      result.checks.filter((check) => ['fail', 'potential_issue'].includes(check.outcome)),
    ).toEqual([]);
  });

  it.each([
    [
      'a save without any confirmation',
      'Save',
      postSave,
      'POST http://127.0.0.1/api/save returned HTTP 200',
    ],
    ['loaded data that is never shown', 'Load users', getUsers, 'Asha Verma'],
  ])('reports %s', (_name, elementName, request, text) => {
    const result = correlate(
      input({ interactions: [interaction({ ...unchanged, elementName, requests: [request] })] }),
    );
    expect(result.findings.map((finding) => finding.checkId)).toEqual([
      'flow.api_success_ui_unchanged',
    ]);
    expect(result.findings[0]?.payload.observation).toContain(text);
    expect(result.findings[0]?.steps).toContain(`Click "${elementName}"`);
  });

  it('reads success only from text that the action added', () => {
    const failed = { ...postSave, status: 500 };
    const result = correlate(
      input({
        interactions: [
          interaction({
            beforeText: 'Saved items',
            afterText: 'Saved items\nCould not be saved',
            requests: [failed],
          }),
        ],
      }),
    );
    const checkIds = result.findings.map((finding) => finding.checkId);
    expect(checkIds).toContain('flow.persistence_failed');
    expect(checkIds).not.toContain('flow.ui_success_api_failed');
  });
});
