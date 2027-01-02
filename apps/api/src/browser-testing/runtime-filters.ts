const THIRD_PARTY =
  /google-analytics|googletagmanager|googleadservices|facebook\.net|hotjar|segment\.(io|com)|mixpanel|doubleclick|adservice|scorecardresearch|clarity\.ms/i;
const NOISE_CONSOLE =
  /download the react devtools|resizeobserver loop|third-party cookie|chrome-extension:|favicon\.ico/i;
const IGNORED_RESOURCE = /favicon\.ico|robots\.txt|sitemap\.xml|\.map(\?|$)|apple-touch-icon/i;
const AUTH_STATUS = /\b(401|403)\b/;

export function isIgnorableConsoleError(message: string, sourceUrl = ''): boolean {
  return (
    NOISE_CONSOLE.test(message) || THIRD_PARTY.test(message) || THIRD_PARTY.test(sourceUrl)
  );
}

export function isHydrationError(message: string): boolean {
  return /hydrat|did not match|text content does not match server/i.test(message);
}

export function isUnhandledRejection(message: string): boolean {
  return /unhandled rejection/i.test(message);
}

export function isCancelledRequest(failureText: string): boolean {
  return /ERR_ABORTED|NS_BINDING_ABORTED|NS_ERROR_ABORT|Load request cancelled|cancelled|canceled/i.test(
    failureText,
  );
}

export function isIgnorableFailedRequest(entry: string): boolean {
  if (IGNORED_RESOURCE.test(entry) || THIRD_PARTY.test(entry) || isCancelledRequest(entry)) {
    return true;
  }
  return AUTH_STATUS.test(entry);
}

export function isSlowApplicationRequest(input: {
  resourceType: string | null;
  durationMs: number | null;
  failed: boolean;
}): boolean {
  if (input.failed || input.durationMs === null) {
    return false;
  }
  if (input.resourceType !== 'fetch' && input.resourceType !== 'xhr') {
    return false;
  }
  return input.durationMs >= 3000;
}
