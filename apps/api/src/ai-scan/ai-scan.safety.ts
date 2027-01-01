const UNSAFE_PATTERN =
  /\b(delete|remove|destroy|logout|sign[\s-]?out|pay|purchase|checkout|buy|unsubscribe|cancel account|close account|change password|reset password|transfer|withdraw|billing)\b/i;

const SENSITIVE_FIELD_PATTERN =
  /\b(password|passwd|ssn|credit.?card|card number|cvv|otp|secret)\b/i;

export function isUnsafeLabel(value: string | null | undefined): boolean {
  return typeof value === 'string' && UNSAFE_PATTERN.test(value);
}

export function isSensitiveField(value: string | null | undefined): boolean {
  return typeof value === 'string' && SENSITIVE_FIELD_PATTERN.test(value);
}

export function syntheticValue(fieldName: string, kind: 'valid' | 'invalid'): string {
  const name = fieldName.toLowerCase();
  if (isSensitiveField(name)) {
    return kind === 'valid' ? 'PrevueSafe1!' : 'x';
  }
  if (name.includes('email')) {
    return kind === 'valid' ? 'tester@example.com' : 'not-an-email';
  }
  if (name.includes('url') || name.includes('website')) {
    return kind === 'valid' ? 'https://example.com' : 'not-a-url';
  }
  if (name.includes('phone') || name.includes('tel')) {
    return kind === 'valid' ? '5550100' : 'abc';
  }
  if (name.includes('number') || name.includes('age') || name.includes('qty')) {
    return kind === 'valid' ? '2' : '-1';
  }
  return kind === 'valid' ? 'Prevue check' : '';
}
