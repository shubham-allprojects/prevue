import { findAccessProblem, readWebOrigins, requireLoopbackHost } from './local-access.js';

const WEB = ['http://localhost:3100'];
const check = (headers: Record<string, string>, method = 'GET') =>
  findAccessProblem(
    { method, headers: { host: 'localhost:3101', ...headers }, localPort: 3101 },
    WEB,
  );

describe('requireLoopbackHost', () => {
  it.each([undefined, '', 'localhost', '127.0.0.1', '::1', '[::1]'])('accepts %s', (host) => {
    expect(() => requireLoopbackHost(host)).not.toThrow();
  });

  it.each(['0.0.0.0', '::', '192.168.1.10', 'example.com', 'localhost.example.com'])(
    'refuses %s',
    (host) => {
      expect(() => requireLoopbackHost(host)).toThrow('HOST must be');
    },
  );
});

describe('readWebOrigins', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts a local frontend address and refuses any other', () => {
    vi.stubEnv('PREVUE_WEB_ORIGIN', 'http://localhost:4200/');
    expect(readWebOrigins()).toEqual(['http://localhost:4200']);
    vi.stubEnv('PREVUE_WEB_ORIGIN', 'https://example.com');
    expect(() => readWebOrigins()).toThrow('PREVUE_WEB_ORIGIN');
  });

  it('accepts the configured HTTPS origin in public mode', () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    vi.stubEnv('PREVUE_PUBLIC_HOST', 'prevue.example.com');
    vi.stubEnv('PREVUE_WEB_ORIGIN', 'https://prevue.example.com');
    expect(readWebOrigins()).toEqual(['https://prevue.example.com']);
  });
});

describe('findAccessProblem', () => {
  it.each([
    ['a direct local request', {}],
    ['the IPv4 loopback name', { host: '127.0.0.1:3101' }],
    ['the IPv6 loopback name', { host: '[::1]:3101' }],
    [
      'the frontend proxy',
      { origin: 'http://localhost:3100', 'x-forwarded-host': 'localhost:3100' },
    ],
    [
      'a page opened from a link',
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
    ],
    [
      'an image on the frontend',
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'no-cors',
        referer: 'http://localhost:3100/',
      },
    ],
  ])('allows %s', (_name, headers) => {
    expect(check(headers)).toBeNull();
  });

  it.each([
    ['a rebound hostname', { host: 'attacker.example:3101' }],
    ['a hostname that starts with localhost', { host: 'localhost.attacker.example:3101' }],
    ['another port in Host', { host: 'localhost:9999' }],
    ['a rebound hostname behind the frontend', { 'x-forwarded-host': 'attacker.example:3100' }],
    ['a foreign origin', { origin: 'https://attacker.example' }],
    ['a sandboxed page', { origin: 'null' }],
    ['another local application', { origin: 'http://localhost:5000' }],
    [
      'a cross-site image or script',
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' },
    ],
    [
      'a cross-site frame',
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
    ],
  ])('refuses %s', (_name, headers) => {
    expect(check(headers)).not.toBeNull();
  });

  it('allows the public hostname in public mode and still refuses a rebound host', () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    vi.stubEnv('PREVUE_PUBLIC_HOST', 'prevue.example.com');
    expect(
      findAccessProblem(
        {
          method: 'GET',
          headers: { host: 'localhost:3101', 'x-forwarded-host': 'prevue.example.com' },
          localPort: 3101,
        },
        ['https://prevue.example.com'],
      ),
    ).toBeNull();
    expect(
      findAccessProblem(
        { method: 'GET', headers: { host: 'attacker.example:3101' }, localPort: 3101 },
        ['https://prevue.example.com'],
      ),
    ).not.toBeNull();
    vi.unstubAllEnvs();
  });

  it('refuses a request without a Host header and a cross-site form post', () => {
    expect(findAccessProblem({ method: 'GET', headers: {}, localPort: 3101 }, WEB)).not.toBeNull();
    expect(
      check(
        {
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        },
        'POST',
      ),
    ).not.toBeNull();
  });
});
