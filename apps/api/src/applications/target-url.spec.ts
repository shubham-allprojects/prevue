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
  });
});
