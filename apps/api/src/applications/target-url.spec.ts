import {
  assertBrowserConnectAllowed,
  assertBrowserRequestAllowed,
  normalizeAndValidateTargetUrl,
  registeredTrafficOrigins,
  TargetUrlValidationError,
} from './target-url.js';

describe('normalizeAndValidateTargetUrl', () => {
  it('normalizes localhost development URLs', async () => {
    await expect(normalizeAndValidateTargetUrl(' http://LOCALHOST:80/app/ ')).resolves.toBe(
      'http://localhost/app/',
    );
    await expect(normalizeAndValidateTargetUrl('http://127.0.0.1:3100')).resolves.toBe(
      'http://127.0.0.1:3100',
    );
    await expect(normalizeAndValidateTargetUrl('http://[::1]:3100/')).resolves.toBe(
      'http://[::1]:3100',
    );
  });

  it('rejects unsafe schemes and credentials', async () => {
    await expect(normalizeAndValidateTargetUrl('file:///etc/passwd')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('ftp://example.com')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(
      normalizeAndValidateTargetUrl('http://user:secret@localhost:3100'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('rejects localhost targets in public mode', async () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    await expect(normalizeAndValidateTargetUrl('http://localhost:3100')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('http://127.0.0.1:3100')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    vi.unstubAllEnvs();
  });

  it('rejects private and metadata addresses', async () => {
    await expect(normalizeAndValidateTargetUrl('http://192.168.1.10')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('http://10.0.0.8')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('http://169.254.169.254/')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('http://2130706433')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('http://localtest.me/')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(normalizeAndValidateTargetUrl('http://127.0.0.1.nip.io/')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(
      normalizeAndValidateTargetUrl('http://[::ffff:127.0.0.1]/'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      normalizeAndValidateTargetUrl('http://[::ffff:192.168.1.10]/'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(normalizeAndValidateTargetUrl('http://[::ffff:10.0.0.8]/')).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(
      normalizeAndValidateTargetUrl('http://[::ffff:169.254.169.254]/'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('rejects unresolved hostnames and allows resolvable public hosts', async () => {
    await expect(
      normalizeAndValidateTargetUrl('https://this-host-does-not-exist-prevue.invalid/'),
    ).rejects.toMatchObject({
      name: 'TargetUrlValidationError',
      message: 'URL hostname could not be resolved.',
    });
    await expect(normalizeAndValidateTargetUrl('https://example.com/docs')).resolves.toBe(
      'https://example.com/docs',
    );
  });

  it('blocks loopback subresources when the scan origin is public', async () => {
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3101/health', 'https://example.com', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('http://169.254.169.254/', 'https://example.com', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('https://example.com/app.js', 'https://example.com', false),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed('https://example.org/app.js', 'https://example.com', false),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3100/app.js', 'http://127.0.0.1:3100', false),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed(
        'http://[::ffff:127.0.0.1]:3101/health',
        'https://example.com',
        false,
      ),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('allows local scan traffic only on the registered loopback origin', async () => {
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3100/app.js', 'http://127.0.0.1:3100', false),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed('http://localhost:3100/app.js', 'http://localhost:3100', false),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed('http://[::1]:3100/app.js', 'http://[::1]:3100', false),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3100/dashboard', 'http://127.0.0.1:3100', true),
    ).resolves.toBeUndefined();
  });

  it('blocks local scan traffic to other loopback ports and representations', async () => {
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3101/health', 'http://127.0.0.1:3100', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('http://localhost:3101/health', 'http://localhost:3100', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('http://[::1]:3101/health', 'http://[::1]:3100', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3100/health', 'http://localhost:3100', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('http://[::1]:3100/health', 'http://127.0.0.1:3100', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed(
        'http://[::ffff:127.0.0.1]:3100/health',
        'http://127.0.0.1:3100',
        false,
      ),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed(
        'http://[::ffff:127.0.0.1]:3101/health',
        'http://127.0.0.1:3100',
        false,
      ),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('https://127.0.0.1:3100/app.js', 'http://127.0.0.1:3100', false),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('blocks local navigation and redirects away from the registered origin', async () => {
    await expect(
      assertBrowserRequestAllowed('http://127.0.0.1:3101/', 'http://127.0.0.1:3100', true),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed('http://localhost:3100/', 'http://127.0.0.1:3100', true),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('allows a registered API origin as a local subresource and blocks other ports', async () => {
    const allowedOrigins = registeredTrafficOrigins(
      'http://127.0.0.1:3100',
      'http://127.0.0.1:3101',
    );
    await expect(
      assertBrowserRequestAllowed(
        'http://127.0.0.1:3101/api/health',
        'http://127.0.0.1:3100',
        false,
        allowedOrigins,
      ),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserRequestAllowed(
        'http://127.0.0.1:3101/',
        'http://127.0.0.1:3100',
        true,
        allowedOrigins,
      ),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserRequestAllowed(
        'http://127.0.0.1:3102/api/health',
        'http://127.0.0.1:3100',
        false,
        allowedOrigins,
      ),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('pins CONNECT tunnels for local scans to the registered loopback port', async () => {
    await expect(
      assertBrowserConnectAllowed('127.0.0.1', 3100, 'https://127.0.0.1:3100'),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserConnectAllowed('localhost', 3100, 'https://localhost:3100'),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserConnectAllowed('::1', 3100, 'https://[::1]:3100'),
    ).resolves.toBeUndefined();
    await expect(
      assertBrowserConnectAllowed('127.0.0.1', 3101, 'https://127.0.0.1:3100'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserConnectAllowed('::1', 3100, 'https://127.0.0.1:3100'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserConnectAllowed('::ffff:127.0.0.1', 3100, 'https://127.0.0.1:3100'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertBrowserConnectAllowed('127.0.0.1', 3100, 'https://example.com'),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });
});
