import {
  detectSecrets,
  isSensitiveKey,
  redactAndTruncate,
  redactSecrets,
  redactValue,
} from './redact.js';

const SECRET = 'hunter2-Value';

describe('redactSecrets', () => {
  it.each([
    ['quoted password', JSON.stringify({ password: SECRET, user: 'ana' })],
    ['access token', JSON.stringify({ access_token: SECRET, expires_in: 3600 })],
    ['plain token', JSON.stringify({ token: SECRET })],
    ['secret', JSON.stringify({ clientSecret: SECRET })],
    ['authorization', JSON.stringify({ authorization: `Bearer ${SECRET}` })],
    [
      'set-cookie array',
      JSON.stringify({ 'set-cookie': [`sid=${SECRET}; Path=/`, `b=${SECRET}`] }),
    ],
    [
      'cookie array that also holds a recognised key',
      JSON.stringify({ 'set-cookie': [`k=sk-proj-${'a1B2'.repeat(8)}`, `sid=${SECRET}`] }),
    ],
    ['object under a sensitive key', JSON.stringify({ token: { value: SECRET } })],
    ['nested objects', JSON.stringify({ data: { user: { credentials: { password: SECRET } } } })],
    ['JSON inside a JSON string', JSON.stringify({ body: JSON.stringify({ password: SECRET }) })],
    [
      'two levels of nested JSON',
      JSON.stringify({ a: JSON.stringify({ b: JSON.stringify({ token: SECRET }) }) }),
    ],
    ['pretty-printed JSON', JSON.stringify({ password: SECRET }, null, 2)],
    ['escaped quote inside the value', JSON.stringify({ password: `a"${SECRET}` })],
    [
      'nested escaped quote inside the value',
      JSON.stringify({ x: JSON.stringify({ password: `a"${SECRET}` }) }),
    ],
    ['value ending in a backslash', JSON.stringify({ password: `${SECRET}\\`, next: 'kept' })],
    ['truncated JSON', `{"user":"ana","password":"${SECRET}`],
    ['HTML-escaped JSON', `<div data-state="{&quot;password&quot;:&quot;${SECRET}&quot;}">`],
    ['form body', `user=ana&password=${SECRET}&remember=1`],
    ['bracketed form body', `user[password]=${SECRET}`],
    ['URL-encoded form body', `user%5Bpassword%5D=${SECRET}`],
    ['query string', `https://app.example/cb?state=1&token=${SECRET}#done`],
    ['key=value holding a URL', `url=https://app.example/?api_key=${SECRET}`],
    ['URL credentials', `https://ana:${SECRET}@app.example/`],
    ['password input', `<input type="password" id="p" value="${SECRET}">`],
    ['CSRF input', `<input type="hidden" name="csrf_token" value='${SECRET}'>`],
    ['CSRF meta tag', `<meta name="csrf-token" content="${SECRET}">`],
    ['authorization header', `Authorization: Bearer ${SECRET}`],
    ['basic authorization header', `authorization: Basic ${SECRET}==`],
    ['cookie header', `Cookie: a=${SECRET}; b=${SECRET}`],
    ['set-cookie header', `Set-Cookie: sid=${SECRET}; Path=/; HttpOnly`],
    ['labelled page text', `Your API key: ${SECRET}`],
    ['label without a separator', `Temporary password ${SECRET} expires soon`],
    ['quoted value with spaces', `password = "two words ${SECRET}"`],
    ['standalone bearer token', `curl -H 'X: Bearer ${SECRET}99'`],
  ])('removes the value from %s', (_name, input) => {
    const redacted = redactSecrets(input);
    expect(redacted).not.toContain(SECRET);
    expect(redacted).toContain('[REDACTED');
  });

  it('keeps redacted JSON parseable and leaves other fields intact', () => {
    const input = {
      password: `a"b\\`,
      token: 12345,
      next: 'kept',
      nested: [{ secret: 'x1', id: 7 }],
      ok: true,
    };
    for (const text of [JSON.stringify(input), JSON.stringify(input, null, 2)]) {
      const parsed = JSON.parse(redactSecrets(text)) as Record<string, unknown>;
      expect(parsed).toEqual({
        password: '[REDACTED:credential]',
        token: '[REDACTED:credential]',
        next: 'kept',
        nested: [{ secret: '[REDACTED:credential]', id: 7 }],
        ok: true,
      });
    }
    const wrapped = JSON.parse(redactSecrets(JSON.stringify({ body: JSON.stringify(input) }))) as {
      body: string;
    };
    expect((JSON.parse(wrapped.body) as { next: string }).next).toBe('kept');
  });

  it.each([
    'GET https://app.example/api/products?page=2&sort=price -> 500',
    'TypeError: Cannot read properties of undefined (reading "map")',
    'Cookie: we use cookies to improve your visit. Accept all?',
    'Enter your password to continue. Forgot password?',
    'The secretary saved the record successfully.',
    '{"passwordRequired":true,"token_type":"bearer","expires_in":3600,"minLength":8}',
    'Content-Type: application/json; charset=utf-8',
  ])('keeps useful debugging text unchanged: %s', (input) => {
    expect(redactSecrets(input)).toBe(input);
  });

  it('keeps names and cookie attributes around a redacted value', () => {
    expect(redactSecrets(`Set-Cookie: sid=${SECRET}; Path=/; HttpOnly`)).toBe(
      'Set-Cookie: sid=[REDACTED:cookie]; Path=/; HttpOnly',
    );
    expect(redactSecrets(`user=ana&password=${SECRET}&page=2`)).toBe(
      'user=ana&password=[REDACTED:credential]&page=2',
    );
  });

  it('removes vendor keys, JWTs and truncated private keys', () => {
    const samples = [
      `sk-proj-${'a1B2'.repeat(8)}`,
      `ghp_${'a1B2'.repeat(9)}`,
      `eyJhbGciOiJIUzI1NiJ9.${'eyJzdWIiOiIx'.repeat(2)}.${'abcDEF123'.repeat(2)}`,
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg',
    ];
    for (const sample of samples) {
      expect(redactSecrets(`before ${sample}`)).toMatch(/^before \[REDACTED:\w+\]$/);
    }
  });

  it('is stable when applied twice and never re-detects redacted values', () => {
    const once = redactSecrets(
      `password=${SECRET} {"token":"${SECRET}"} Authorization: Bearer ${SECRET}`,
    );
    expect(redactSecrets(once)).toBe(once);
    expect(detectSecrets(once)).toEqual([]);
  });

  it('redacts before truncating so that no fragment survives', () => {
    const text = `${'x'.repeat(90)} password=${SECRET}`;
    expect(redactAndTruncate(text, 105)).not.toContain('hunt');
    expect(redactAndTruncate(text, 105)).toHaveLength(105);
  });

  it('stays fast on large input', () => {
    const startedAt = Date.now();
    redactSecrets('"a":'.repeat(50_000));
    redactSecrets('a.b-c_'.repeat(50_000));
    redactSecrets('<input '.repeat(20_000));
    redactSecrets('\\'.repeat(20_000));
    expect(Date.now() - startedAt).toBeLessThan(3000);
  });
});

describe('redactValue', () => {
  it('redacts nested keys, header lists and JSON strings while keeping the shape', () => {
    const payload = {
      url: `https://app.example/api?token=${SECRET}`,
      status: 401,
      headers: [
        { name: 'Authorization', value: `Bearer ${SECRET}` },
        { name: 'Accept', value: 'application/json' },
      ],
      body: JSON.stringify({ user: 'ana', password: SECRET }),
      session: { 'set-cookie': [`sid=${SECRET}`] },
      usage: { total_tokens: 42 },
      empty: null,
    };
    const redacted = redactValue(payload);
    expect(JSON.stringify(redacted)).not.toContain(SECRET);
    expect(redacted.status).toBe(401);
    expect(redacted.headers[1]).toEqual({ name: 'Accept', value: 'application/json' });
    expect((JSON.parse(redacted.body) as { user: string }).user).toBe('ana');
    expect(redacted.usage.total_tokens).toBe(42);
    expect(redacted.empty).toBeNull();
    expect(JSON.stringify(payload)).toContain(SECRET);
  });
});

describe('isSensitiveKey', () => {
  it('separates secrets from keys that only describe them', () => {
    for (const key of [
      'password',
      'newPassword',
      'X-Api-Key',
      'refresh_token',
      'Set-Cookie',
      'db.secret',
      'otp',
    ]) {
      expect(isSensitiveKey(key)).toBe(true);
    }
    for (const key of [
      'passwordPolicy',
      'token_type',
      'secretary',
      'title',
      'selector',
      'checkId',
      'elementName',
    ]) {
      expect(isSensitiveKey(key)).toBe(false);
    }
  });
});
