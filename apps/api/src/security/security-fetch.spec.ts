import { TargetUrlValidationError } from '../applications/target-url.js';
import { assertAuthorizedUrl } from './security-fetch.js';

describe('assertAuthorizedUrl loopback origin pinning', () => {
  it('allows the registered local origin and blocks other loopback ports', async () => {
    const origins = new Set(['http://127.0.0.1:3100']);
    await expect(assertAuthorizedUrl('http://127.0.0.1:3100/login', origins)).resolves.toBe(
      'http://127.0.0.1:3100/login',
    );
    await expect(assertAuthorizedUrl('http://127.0.0.1:3101/login', origins)).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(assertAuthorizedUrl('http://localhost:3100/login', origins)).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(assertAuthorizedUrl('http://[::1]:3100/login', origins)).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(
      assertAuthorizedUrl('http://[::ffff:127.0.0.1]:3101/login', origins),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });
});
