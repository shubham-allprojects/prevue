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
    if (isBlockedLiteralIpv4(parsed.hostname) || isBlockedPublicHostname(parsed.hostname)) {
      return { error: 'URL must not target a private or reserved address.' };
    }
    if (!isUsableHostname(parsed.hostname)) {
      return { error: 'Enter a valid URL, such as https://example.com.' };
    }
    return { url: parsed.toString() };
  } catch {
    return { error: 'Enter a valid URL, such as https://example.com.' };
  }
}

/** Returns a URL that is safe to use as a link, or null when it is not a valid HTTP or HTTPS URL. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) {
    return null;
  }
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function isUsableHostname(hostname: string): boolean {
  if (hostname === '' || hostname.includes('%')) {
    return false;
  }
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
  ) {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    return true;
  }
  return hostname.includes('.') && /^[a-z0-9.-]+$/i.test(hostname);
}

function isBlockedPublicHostname(hostname: string): boolean {
  if (process.env.NEXT_PUBLIC_PREVUE_PUBLIC !== '1') {
    return false;
  }
  const normalized = hostname.toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '[::1]' ||
    normalized === '::1' ||
    normalized.endsWith('.localhost')
  );
}

function isBlockedLiteralIpv4(hostname: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    return false;
  }
  const octets = hostname.split('.').map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return true;
  }
  const [first, second] = octets;
  if (first === 127) {
    return process.env.NEXT_PUBLIC_PREVUE_PUBLIC === '1';
  }
  return (
    first === 0 ||
    first === 10 ||
    first === 255 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    first >= 224
  );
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
