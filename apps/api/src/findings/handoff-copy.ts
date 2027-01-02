export const EXPECTED_BY_CHECK: Record<string, string> = {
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

export const SUGGESTED_FIX_BY_CHECK: Record<string, string> = {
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
