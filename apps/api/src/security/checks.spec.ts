import {
  evaluateCookies,
  evaluateDependencies,
  evaluateHeaders,
  evaluatePackageManifest,
  evaluateRedirect,
  evaluateTls,
  findMixedContent,
  parseSetCookie,
} from './checks.js';
import { containsSecret, detectSecrets, redactSecrets } from './redact.js';

describe('security checks', () => {
  it('passes a hardened HTTPS header set and fails a missing CSP', () => {
    const secure = evaluateHeaders('https://app.example/', {
      'content-security-policy': "default-src 'self'",
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'permissions-policy': 'camera=()',
      'strict-transport-security': 'max-age=31536000',
    });
    expect(secure.every((result) => result.outcome === 'pass')).toBe(true);

    const insecure = evaluateHeaders('https://app.example/', {});
    expect(
      insecure.some(
        (result) => result.checkId === 'sec.headers.csp_missing' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      insecure.some(
        (result) => result.checkId === 'sec.headers.hsts_missing' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      insecure.some(
        (result) =>
          result.checkId === 'sec.headers.referrer_missing' && result.outcome === 'potential_issue',
      ),
    ).toBe(true);
  });

  it('does not require HSTS or Secure cookies on HTTP targets', () => {
    const headers = evaluateHeaders('http://127.0.0.1/', {});
    expect(headers.find((result) => result.checkId === 'sec.headers.hsts_missing')?.outcome).toBe(
      'untested',
    );
    const cookies = evaluateCookies('http://127.0.0.1/', ['session=abc; Path=/']);
    expect(cookies.find((result) => result.checkId === 'sec.cookie.secure_missing')?.outcome).toBe(
      'untested',
    );
    expect(
      cookies.find((result) => result.checkId === 'sec.cookie.httponly_missing')?.outcome,
    ).toBe('fail');
  });

  it('detects insecure cookie attributes without retaining cookie values', () => {
    const parsed = parseSetCookie('session=super-secret; Path=/; SameSite=None');
    expect(parsed).toEqual({ name: 'session', httpOnly: false, secure: false, sameSite: 'None' });
    const results = evaluateCookies('https://app.example/', [
      'session=super-secret; Path=/; SameSite=None',
    ]);
    expect(
      results.some(
        (result) =>
          result.checkId === 'sec.cookie.samesite_none_insecure' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(JSON.stringify(results)).not.toContain('super-secret');
  });

  it('flags mixed content only on HTTPS pages', () => {
    expect(
      findMixedContent('https://app.example/', [
        'http://cdn.example/app.js',
        'https://app.example/app.js',
      ]),
    ).toEqual(['http://cdn.example/app.js']);
    expect(findMixedContent('http://app.example/', ['http://cdn.example/app.js'])).toEqual([]);
  });

  it('detects open and insecure redirects without following them', () => {
    const open = evaluateRedirect(
      'https://app.example/out',
      302,
      'https://evil.example/phish',
      new Set(['https://app.example']),
    );
    expect(open.find((result) => result.checkId === 'sec.redirect.open')?.outcome).toBe('fail');
    const downgrade = evaluateRedirect(
      'https://app.example/out',
      302,
      'http://app.example/',
      new Set(['https://app.example', 'http://app.example']),
    );
    expect(downgrade.find((result) => result.checkId === 'sec.redirect.insecure')?.outcome).toBe(
      'fail',
    );
  });

  it('redacts secrets and classifies private keys separately from credentials', () => {
    const source = 'aws=AKIAIOSFODNN7EXAMPLE password=super-secret-value';
    const redacted = redactSecrets(source);
    expect(containsSecret(redacted, 'AKIAIOSFODNN7EXAMPLE')).toBe(false);
    expect(containsSecret(redacted, 'super-secret-value')).toBe(false);
    expect(detectSecrets(source).map((item) => item.checkId)).toEqual(
      expect.arrayContaining(['sec.sensitive.credential']),
    );
    expect(
      detectSecrets('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----')[0]?.checkId,
    ).toBe('sec.sensitive.private_key');
  });

  it('flags known vulnerable libraries and exposed manifests', () => {
    expect(
      evaluateDependencies('https://app.example/jquery.js', 'jquery-1.8.3.min.js')[0]?.outcome,
    ).toBe('fail');
    expect(
      evaluateDependencies('https://app.example/jquery.js', 'jquery-3.7.1.min.js')[0]?.outcome,
    ).toBe('pass');
    const exposed = evaluatePackageManifest(
      'https://app.example/package.json',
      200,
      '{"dependencies":{"jquery":"1.8.3"}}',
    );
    expect(
      exposed.some(
        (result) =>
          result.checkId === 'sec.dependency.manifest_exposed' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      exposed.some(
        (result) => result.checkId === 'sec.dependency.vulnerable' && result.outcome === 'fail',
      ),
    ).toBe(true);
  });

  it('classifies weak TLS protocol, expiry, hostname and trust', () => {
    const results = evaluateTls(
      'https://app.example/',
      {
        protocol: 'TLSv1',
        authorized: false,
        authorizationError: 'self signed certificate',
        validTo: 'Jan 1 2020 00:00:00 GMT',
        subjectAltNames: ['other.example'],
        commonName: 'other.example',
      },
      'app.example',
    );
    expect(results.every((result) => result.outcome === 'fail')).toBe(true);
  });
});
