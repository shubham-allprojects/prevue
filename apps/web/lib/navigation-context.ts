const SCANS_LIST_HREF_KEY = 'prevue.scansListHref';
const RECYCLE_BIN_HREF_KEY = 'prevue.recycleBinHref';

function readStoredHref(key: string, fallback: string, allowed: (href: string) => boolean): string {
  if (typeof window === 'undefined') {
    return fallback;
  }

  try {
    const stored = window.sessionStorage.getItem(key);
    return stored && allowed(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredHref(key: string, href: string) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.setItem(key, href);
  } catch {
    // Ignore storage failures and keep the fallback destination.
  }
}

export function scansListHref(page: number): string {
  return page > 1 ? `/?page=${page}` : '/';
}

export function recycleBinHref(page: number): string {
  return page > 1 ? `/recycle-bin?page=${page}` : '/recycle-bin';
}

export function rememberScansListHref(href: string) {
  writeStoredHref(SCANS_LIST_HREF_KEY, href);
}

export function rememberRecycleBinHref(href: string) {
  writeStoredHref(RECYCLE_BIN_HREF_KEY, href);
}

export function readScansListHref(): string {
  return readStoredHref(SCANS_LIST_HREF_KEY, '/', (href) => href === '/' || href.startsWith('/?'));
}

export function readRecycleBinHref(): string {
  return readStoredHref(
    RECYCLE_BIN_HREF_KEY,
    '/recycle-bin',
    (href) => href === '/recycle-bin' || href.startsWith('/recycle-bin?'),
  );
}

export function readPageParam(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

export function scanDetailsHref(scanId: string, search = ''): string {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  params.delete('finding');
  const query = params.toString();
  return query ? `/scans/${scanId}?${query}` : `/scans/${scanId}`;
}
