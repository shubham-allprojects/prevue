export type SecurityOutcome = 'pass' | 'fail' | 'error' | 'potential_issue' | 'untested';

export type SecurityCheckResult = {
  checkId: string;
  target: string;
  outcome: SecurityOutcome;
  detail: string;
};

export type ParsedCookie = {
  name: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string | null;
};

const SAFE_HEADER_CHECKS: Array<{
  checkId: string;
  missingDetail: string;
  present: (headers: Record<string, string>, https: boolean) => boolean;
  httpsOnly?: boolean;
  optional?: boolean;
}> = [
  {
    checkId: 'sec.headers.csp_missing',
    missingDetail: 'Content-Security-Policy header is missing.',
    present: (headers) => Boolean(headers['content-security-policy']),
  },
  {
    checkId: 'sec.headers.nosniff_missing',
    missingDetail: 'X-Content-Type-Options header is missing.',
    present: (headers) => (headers['x-content-type-options'] ?? '').toLowerCase() === 'nosniff',
  },
  {
    checkId: 'sec.headers.frame_missing',
    missingDetail: 'Clickjacking protection is missing.',
    present: (headers) => {
      const frame = (headers['x-frame-options'] ?? '').toLowerCase();
      const csp = (headers['content-security-policy'] ?? '').toLowerCase();
      return frame === 'deny' || frame === 'sameorigin' || csp.includes('frame-ancestors');
    },
  },
  {
    checkId: 'sec.headers.referrer_missing',
    missingDetail: 'Referrer-Policy header is missing.',
    present: (headers) => Boolean(headers['referrer-policy']),
    optional: true,
  },
  {
    checkId: 'sec.headers.permissions_missing',
    missingDetail: 'Permissions-Policy header is missing.',
    present: (headers) => Boolean(headers['permissions-policy']),
    optional: true,
  },
  {
    checkId: 'sec.headers.hsts_missing',
    missingDetail: 'Strict-Transport-Security header is missing.',
    present: (headers) => Boolean(headers['strict-transport-security']),
    httpsOnly: true,
  },
];

const VULNERABLE_LIBRARIES: Array<{ name: string; below: string; pattern: RegExp }> = [
  { name: 'jquery', below: '3.5.0', pattern: /jquery(?:@|-|\.|\/)(\d+\.\d+\.\d+)/i },
  { name: 'lodash', below: '4.17.21', pattern: /lodash(?:@|-|\.|\/)(\d+\.\d+\.\d+)/i },
  { name: 'angular', below: '1.8.0', pattern: /angular(?:@|-|\.|\/)(1\.\d+\.\d+)/i },
];

export function normalizeHeaders(
  headers: Headers | Record<string, string>,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      normalized[key.toLowerCase()] = value;
    });
    return normalized;
  }
  for (const [key, value] of Object.entries(headers)) {
    normalized[key.toLowerCase()] = value;
  }
  return normalized;
}

export function evaluateHeaders(
  url: string,
  headers: Record<string, string>,
): SecurityCheckResult[] {
  const https = url.startsWith('https:');
  const results: SecurityCheckResult[] = [];
  for (const check of SAFE_HEADER_CHECKS) {
    if (check.httpsOnly && !https) {
      results.push({
        checkId: check.checkId,
        target: url,
        outcome: 'untested',
        detail: 'HSTS is evaluated only for HTTPS responses.',
      });
      continue;
    }
    const ok = check.present(headers, https);
    results.push({
      checkId: check.checkId,
      target: url,
      outcome: ok ? 'pass' : check.optional ? 'potential_issue' : 'fail',
      detail: ok ? `${check.checkId} passed.` : check.missingDetail,
    });
  }

  const csp = headers['content-security-policy'] ?? '';
  const unsafe = /\bunsafe-inline\b|\bunsafe-eval\b/i.test(csp);
  results.push({
    checkId: 'sec.headers.csp_unsafe',
    target: url,
    outcome: csp === '' ? 'untested' : unsafe ? 'fail' : 'pass',
    detail: unsafe
      ? 'Content-Security-Policy allows unsafe-inline or unsafe-eval.'
      : 'Content-Security-Policy does not allow unsafe-inline or unsafe-eval.',
  });
  return results;
}

export function parseSetCookie(header: string): ParsedCookie | null {
  const [pair, ...attributes] = header.split(';').map((part) => part.trim());
  const name = pair?.split('=')[0]?.trim();
  if (!name) {
    return null;
  }
  const flags = attributes.map((item) => item.toLowerCase());
  const sameSite = attributes.find((item) => item.toLowerCase().startsWith('samesite='));
  return {
    name,
    httpOnly: flags.includes('httponly'),
    secure: flags.includes('secure'),
    sameSite: sameSite ? (sameSite.split('=')[1]?.trim() ?? null) : null,
  };
}

export function evaluateCookies(url: string, setCookieHeaders: string[]): SecurityCheckResult[] {
  const https = url.startsWith('https:');
  const results: SecurityCheckResult[] = [];
  if (setCookieHeaders.length === 0) {
    results.push({
      checkId: 'sec.cookie.httponly_missing',
      target: url,
      outcome: 'pass',
      detail: 'No Set-Cookie headers were returned.',
    });
    return results;
  }

  for (const header of setCookieHeaders) {
    const cookie = parseSetCookie(header);
    if (cookie === null) {
      continue;
    }
    const target = `${url}#cookie:${cookie.name}`;
    results.push({
      checkId: 'sec.cookie.httponly_missing',
      target,
      outcome: cookie.httpOnly ? 'pass' : 'fail',
      detail: cookie.httpOnly
        ? `Cookie ${cookie.name} includes HttpOnly.`
        : `Cookie ${cookie.name} is missing HttpOnly.`,
    });
    results.push({
      checkId: 'sec.cookie.secure_missing',
      target,
      outcome: !https ? 'untested' : cookie.secure ? 'pass' : 'fail',
      detail: !https
        ? 'Secure is evaluated for HTTPS cookies.'
        : cookie.secure
          ? `Cookie ${cookie.name} includes Secure.`
          : `Cookie ${cookie.name} is missing Secure.`,
    });
    const sameSite = cookie.sameSite?.toLowerCase() ?? null;
    results.push({
      checkId: 'sec.cookie.samesite_missing',
      target,
      outcome: sameSite === null ? 'fail' : 'pass',
      detail:
        sameSite === null
          ? `Cookie ${cookie.name} is missing SameSite.`
          : `Cookie ${cookie.name} sets SameSite=${sameSite}.`,
    });
    results.push({
      checkId: 'sec.cookie.samesite_none_insecure',
      target,
      outcome: sameSite === 'none' && !cookie.secure ? 'fail' : 'pass',
      detail:
        sameSite === 'none' && !cookie.secure
          ? `Cookie ${cookie.name} uses SameSite=None without Secure.`
          : `Cookie ${cookie.name} does not use an insecure SameSite=None combination.`,
    });
  }
  return results;
}

export function evaluateRedirect(
  fromUrl: string,
  status: number,
  location: string | null,
  authorizedOrigins: Set<string>,
): SecurityCheckResult[] {
  if (status < 300 || status >= 400) {
    return [
      {
        checkId: 'sec.redirect.insecure',
        target: fromUrl,
        outcome: 'pass',
        detail: 'Response is not a redirect.',
      },
    ];
  }
  if (location === null || location.trim() === '') {
    return [
      {
        checkId: 'sec.redirect.insecure',
        target: fromUrl,
        outcome: 'fail',
        detail: 'Redirect response did not include a Location header.',
      },
    ];
  }

  let resolved: URL;
  try {
    resolved = new URL(location, fromUrl);
  } catch {
    return [
      {
        checkId: 'sec.redirect.insecure',
        target: fromUrl,
        outcome: 'fail',
        detail: 'Redirect Location is not a valid URL.',
      },
    ];
  }

  const results: SecurityCheckResult[] = [];
  const insecureScheme = resolved.protocol !== 'http:' && resolved.protocol !== 'https:';
  const downgrade = fromUrl.startsWith('https:') && resolved.protocol === 'http:';
  results.push({
    checkId: 'sec.redirect.insecure',
    target: fromUrl,
    outcome: insecureScheme || downgrade ? 'fail' : 'pass',
    detail: insecureScheme
      ? 'Redirect uses a non-HTTP scheme.'
      : downgrade
        ? 'HTTPS response redirects to HTTP.'
        : 'Redirect scheme is HTTP or HTTPS.',
  });

  const open = !authorizedOrigins.has(resolved.origin);
  results.push({
    checkId: 'sec.redirect.open',
    target: fromUrl,
    outcome: open ? 'fail' : 'pass',
    detail: open
      ? `Redirect leaves the authorized origin for ${resolved.origin}.`
      : 'Redirect stays on an authorized origin.',
  });
  return results;
}

export function findExternalNavigations(
  pageUrl: string,
  html: string,
  authorizedOrigins: Set<string>,
): string[] {
  const hrefs = [...html.matchAll(/\b(?:href|src|action)\s*=\s*["']([^"']+)["']/gi)].map(
    (match) => match[1],
  );
  const external: string[] = [];
  for (const href of hrefs) {
    try {
      const resolved = new URL(href, pageUrl);
      if (
        (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
        !authorizedOrigins.has(resolved.origin)
      ) {
        external.push(resolved.toString());
      }
    } catch {
      // Ignore unparseable markup URLs.
    }
  }
  return [...new Set(external)].sort();
}

export function findMixedContent(pageUrl: string, resourceUrls: string[]): string[] {
  if (!pageUrl.startsWith('https:')) {
    return [];
  }
  return [...new Set(resourceUrls.filter((url) => url.startsWith('http:')))].sort();
}

export function extractResourceUrls(pageUrl: string, html: string): string[] {
  const values = [...html.matchAll(/\b(?:href|src|action)\s*=\s*["']([^"']+)["']/gi)].map(
    (match) => match[1],
  );
  const urls: string[] = [];
  for (const value of values) {
    try {
      urls.push(new URL(value, pageUrl).toString());
    } catch {
      // Ignore unparseable markup URLs.
    }
  }
  return urls;
}

export function evaluateDependencies(target: string, source: string): SecurityCheckResult[] {
  const results: SecurityCheckResult[] = [];
  for (const library of VULNERABLE_LIBRARIES) {
    const match = source.match(library.pattern);
    if (match?.[1] === undefined) {
      continue;
    }
    const vulnerable = compareVersions(match[1], library.below) < 0;
    results.push({
      checkId: 'sec.dependency.vulnerable',
      target: `${target}#${library.name}@${match[1]}`,
      outcome: vulnerable ? 'fail' : 'pass',
      detail: vulnerable
        ? `${library.name} ${match[1]} is below the reviewed safe version ${library.below}.`
        : `${library.name} ${match[1]} is at or above the reviewed safe version ${library.below}.`,
    });
  }
  return results;
}

export function evaluatePackageManifest(
  url: string,
  status: number,
  body: string,
): SecurityCheckResult[] {
  if (status === 404 || status === 405) {
    return [
      {
        checkId: 'sec.dependency.manifest_exposed',
        target: url,
        outcome: 'pass',
        detail: 'Package manifest is not publicly exposed.',
      },
    ];
  }
  if (status < 200 || status >= 300) {
    return [
      {
        checkId: 'sec.dependency.manifest_exposed',
        target: url,
        outcome: 'untested',
        detail: `Package manifest request returned HTTP ${status}.`,
      },
    ];
  }

  const results: SecurityCheckResult[] = [
    {
      checkId: 'sec.dependency.manifest_exposed',
      target: url,
      outcome: 'fail',
      detail: 'A package manifest is publicly reachable.',
    },
  ];
  try {
    const parsed = JSON.parse(body) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const packages = { ...parsed.dependencies, ...parsed.devDependencies };
    for (const [name, version] of Object.entries(packages)) {
      results.push(...evaluateDependencies(url, `${name}@${version.replace(/^[^\d]*/, '')}`));
    }
  } catch {
    results.push(...evaluateDependencies(url, body));
  }
  return results;
}

export type TlsInspection = {
  protocol: string | null;
  authorized: boolean;
  authorizationError: string | null;
  validTo: string | null;
  subjectAltNames: string[];
  commonName: string | null;
};

export function evaluateTls(
  target: string,
  inspection: TlsInspection,
  hostname: string,
): SecurityCheckResult[] {
  const results: SecurityCheckResult[] = [];
  const protocol = inspection.protocol ?? '';
  const weakProtocol = protocol === 'TLSv1' || protocol === 'TLSv1.1' || protocol === 'SSLv3';
  results.push({
    checkId: 'sec.tls.protocol',
    target,
    outcome: weakProtocol ? 'fail' : protocol.startsWith('TLS') ? 'pass' : 'fail',
    detail: weakProtocol
      ? `TLS protocol ${protocol} is outdated.`
      : `TLS protocol ${protocol || 'unknown'} observed.`,
  });

  const expired = inspection.validTo !== null && Date.parse(inspection.validTo) < Date.now();
  results.push({
    checkId: 'sec.tls.expired',
    target,
    outcome: expired ? 'fail' : 'pass',
    detail: expired
      ? 'TLS certificate is expired.'
      : 'TLS certificate is within its validity period.',
  });

  const names = [
    ...inspection.subjectAltNames,
    ...(inspection.commonName === null ? [] : [inspection.commonName]),
  ].map((item) => item.toLowerCase());
  const host = hostname.toLowerCase();
  const hostnameOk = names.some(
    (name) => name === host || (name.startsWith('*.') && host.endsWith(name.slice(1))),
  );
  results.push({
    checkId: 'sec.tls.hostname',
    target,
    outcome: hostnameOk ? 'pass' : 'fail',
    detail: hostnameOk
      ? 'TLS certificate matches the authorized hostname.'
      : 'TLS certificate does not match the authorized hostname.',
  });

  results.push({
    checkId: 'sec.tls.untrusted',
    target,
    outcome: inspection.authorized ? 'pass' : 'fail',
    detail: inspection.authorized
      ? 'TLS certificate chain is trusted.'
      : `TLS certificate is not trusted${inspection.authorizationError ? `: ${inspection.authorizationError}` : '.'}`,
  });
  return results;
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split('.').map((part) => Number(part));
  const rightParts = right.split('.').map((part) => Number(part));
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const delta = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (delta !== 0) {
      return delta;
    }
  }
  return 0;
}
