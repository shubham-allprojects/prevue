export function normalizeScanUrl(value: string): { url: string } | { error: string } {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { error: 'Enter an application URL.' };
  }
  if (trimmed.length > 2048) {
    return { error: 'URL must be at most 2048 characters.' };
  }
  if (/\s/.test(trimmed)) {
    return { error: 'Enter a valid URL, such as https://example.com.' };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: 'URL must start with http:// or https://.' };
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return { error: 'URL must not include a username or password.' };
    }
    if (!isUsableHostname(parsed.hostname)) {
      return { error: 'Enter a valid URL, such as https://example.com.' };
    }
    return { url: parsed.toString() };
  } catch {
    return { error: 'Enter a valid URL, such as https://example.com.' };
  }
}

function isUsableHostname(hostname: string): boolean {
  if (hostname === '' || hostname.includes('%')) {
    return false;
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1') {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    return true;
  }
  return hostname.includes('.') && /^[a-z0-9.-]+$/i.test(hostname);
}

export function applicationNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const name = `${parsed.hostname}${path}`.slice(0, 80);
    return name.length > 0 ? name : 'Scanned application';
  } catch {
    return 'Scanned application';
  }
}

export function urlsMatch(left: string, right: string): boolean {
  try {
    const a = new URL(left);
    const b = new URL(right);
    return (
      a.origin === b.origin &&
      a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '') &&
      a.search === b.search
    );
  } catch {
    return left === right;
  }
}
