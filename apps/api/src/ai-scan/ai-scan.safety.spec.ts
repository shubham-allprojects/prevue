import { isSensitiveField, isUnsafeLabel, syntheticValue } from './ai-scan.safety.js';

describe('AI scan safety', () => {
  it('blocks destructive and financial actions', () => {
    expect(isUnsafeLabel('Delete account')).toBe(true);
    expect(isUnsafeLabel('Pay now')).toBe(true);
    expect(isUnsafeLabel('Save changes')).toBe(false);
  });

  it('uses synthetic values and never real personal data', () => {
    expect(isSensitiveField('Password')).toBe(true);
    expect(syntheticValue('email', 'invalid')).toBe('not-an-email');
    expect(syntheticValue('email', 'valid')).toBe('tester@example.com');
  });
});
