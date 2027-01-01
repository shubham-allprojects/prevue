const FINDING_OPENED_FROM_SCAN_KEY = 'prevue.findingOpenedFromScan';
const listeners = new Set<() => void>();

function emitFindingQueryChange() {
  listeners.forEach((listener) => listener());
}

function readOpenedFromScanFlag(): boolean {
  try {
    return window.sessionStorage.getItem(FINDING_OPENED_FROM_SCAN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOpenedFromScanFlag(opened: boolean) {
  try {
    if (opened) {
      window.sessionStorage.setItem(FINDING_OPENED_FROM_SCAN_KEY, '1');
    } else {
      window.sessionStorage.removeItem(FINDING_OPENED_FROM_SCAN_KEY);
    }
  } catch {
    // Ignore storage failures and fall back to URL replacement.
  }
}

function handleFindingPopState() {
  if (!getFindingQuery()) {
    writeOpenedFromScanFlag(false);
  }
}

export function subscribeFindingQuery(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  window.addEventListener('popstate', handleFindingPopState);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
    window.removeEventListener('popstate', handleFindingPopState);
  };
}

export function getFindingQuery() {
  return new URLSearchParams(window.location.search).get('finding');
}

export function getLocationSearch() {
  return window.location.search;
}

function findingQueryHref(findingId: string | null) {
  const url = new URL(window.location.href);
  if (findingId) {
    url.searchParams.set('finding', findingId);
  } else {
    url.searchParams.delete('finding');
  }

  const search = url.searchParams.toString();
  return search ? `${url.pathname}?${search}` : url.pathname;
}

export function findingScanDetailsHref(
  scanId: string,
  findingId: string,
  query: Record<string, string | string[] | undefined>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of [value ?? []].flat()) {
      params.append(key, item);
    }
  }
  params.set('finding', findingId);
  return `/scans/${scanId}?${params.toString()}`;
}

export function currentScanDetailsHref(scanId: string) {
  if (typeof window === 'undefined') {
    return `/scans/${scanId}`;
  }
  return findingQueryHref(null).startsWith(`/scans/${scanId}`)
    ? findingQueryHref(null)
    : `/scans/${scanId}`;
}

export function writeFindingQuery(findingId: string | null, mode: 'push' | 'replace') {
  const href = findingQueryHref(findingId);
  const nextState = window.history.state;
  if (mode === 'push') {
    window.history.pushState(nextState, '', href);
  } else {
    window.history.replaceState(nextState, '', href);
  }
  if (!findingId) {
    writeOpenedFromScanFlag(false);
  }
  emitFindingQueryChange();
}

export function openFindingQuery(findingId: string) {
  const currentFindingId = getFindingQuery();
  if (!currentFindingId) {
    writeOpenedFromScanFlag(true);
    writeFindingQuery(findingId, 'push');
    return;
  }
  if (currentFindingId !== findingId) {
    writeFindingQuery(findingId, 'replace');
  }
}

export function closeFindingQuery() {
  if (!getFindingQuery()) {
    writeOpenedFromScanFlag(false);
    return;
  }
  if (readOpenedFromScanFlag()) {
    writeOpenedFromScanFlag(false);
    window.history.back();
    return;
  }
  writeFindingQuery(null, 'replace');
}
