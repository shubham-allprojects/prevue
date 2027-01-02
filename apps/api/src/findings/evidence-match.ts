export function sanitizeToken(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9._-]+/g, '_');
}

export function evidenceFileName(relativePath: string): string {
  const normalized = relativePath.replaceAll('\\', '/');
  const separator = normalized.lastIndexOf('/');
  return separator >= 0 ? normalized.slice(separator + 1) : normalized;
}

export function unprefixedEvidenceFileName(relativePath: string): string {
  return evidenceFileName(relativePath).replace(/^(chromium|firefox|webkit)-/, '');
}

export function httpUrlFromTarget(target: string): string | null {
  const match = target.match(/https?:\/\/[^\s#]+/);
  return match?.[0] ?? null;
}

export function evidenceMatchesFinding(
  relativePath: string,
  checkId: string,
  target: string,
): boolean {
  const file = unprefixedEvidenceFileName(relativePath);
  const checkToken = sanitizeToken(checkId);
  const targetToken = sanitizeToken(target);
  const routeUrl = httpUrlFromTarget(target);
  const routeToken = routeUrl === null ? '' : sanitizeToken(routeUrl);
  const fingerprintToken = sanitizeToken(`${checkId}:${target}`);

  if (checkId.startsWith('sec.')) {
    return relativePath.includes(checkToken);
  }
  if (checkId.startsWith('a11y.') || checkId.startsWith('perf.')) {
    return (
      relativePath.includes(checkToken) ||
      relativePath.includes(targetToken.slice(0, 60)) ||
      relativePath.includes(sanitizeToken(target.slice(0, 40)))
    );
  }

  if (
    file.includes(checkToken) &&
    (targetToken.length === 0 ||
      file.includes(targetToken.slice(0, 60)) ||
      file.includes(targetToken.slice(0, 40)))
  ) {
    return true;
  }
  if (file.includes(fingerprintToken.slice(0, 80))) {
    return true;
  }

  if (routeToken.length === 0) {
    return false;
  }

  if (
    checkId === 'console.error' &&
    file.startsWith('console-') &&
    file.includes(routeToken.slice(0, 60))
  ) {
    return true;
  }
  if (
    (checkId === 'network.request_failed' || checkId.startsWith('page.')) &&
    file.startsWith('network-') &&
    file.includes(routeToken.slice(0, 60))
  ) {
    return true;
  }
  if (
    checkId.startsWith('page.') &&
    (file.startsWith('page-') || file.startsWith('snapshot-page-')) &&
    file.includes(routeToken.slice(0, 60))
  ) {
    return true;
  }
  if (
    checkId.startsWith('flow.') &&
    file.startsWith('correlation-') &&
    file.includes(fingerprintToken.slice(0, 80))
  ) {
    return true;
  }
  if (
    checkId.startsWith('flow.') &&
    routeToken.length > 0 &&
    (file.startsWith('page-') ||
      file.startsWith('snapshot-page-') ||
      file.startsWith('console-')) &&
    file.includes(routeToken.slice(0, 60))
  ) {
    return true;
  }

  return false;
}

export function relatedEvidencePaths(payload: Record<string, unknown> | null): string[] {
  if (payload === null || !Array.isArray(payload.relatedEvidencePaths)) {
    return [];
  }
  return payload.relatedEvidencePaths.filter((item): item is string => typeof item === 'string');
}
