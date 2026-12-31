import { normalizeAndValidateTargetUrl, TargetUrlValidationError } from './target-url.js';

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
    const { assertBrowserRequestAllowed } = await import('./target-url.js');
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
      assertBrowserRequestAllowed('http://127.0.0.1:3100/app.js', 'http://127.0.0.1:3100', false),
    ).resolves.toBeUndefined();
  });
});
