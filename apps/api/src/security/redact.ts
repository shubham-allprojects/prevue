const SECRET_PATTERNS: Array<{ kind: string; pattern: RegExp }> = [
  { kind: 'private_key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'aws_access_key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    kind: 'credential',
    pattern:
      /(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[^\s"'&,;]{4,}/gi,
  },
];

export type SecretMatch = {
  kind: string;
  checkId: 'sec.sensitive.private_key' | 'sec.sensitive.credential';
};

export function detectSecrets(value: string): SecretMatch[] {
  const matches: SecretMatch[] = [];
  const seen = new Set<string>();
  for (const item of SECRET_PATTERNS) {
    item.pattern.lastIndex = 0;
    if (!item.pattern.test(value)) {
      continue;
    }
    const checkId = item.kind === 'private_key' ? 'sec.sensitive.private_key' : 'sec.sensitive.credential';
    const key = `${checkId}:${item.kind}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    matches.push({ kind: item.kind, checkId });
  }
  return matches;
}

export function redactSecrets(value: string): string {
  let redacted = value;
  for (const item of SECRET_PATTERNS) {
    item.pattern.lastIndex = 0;
    redacted = redacted.replace(item.pattern, `[REDACTED:${item.kind}]`);
  }
  redacted = redacted.replace(/(set-cookie:\s*[^=]+=)[^;\s]+/gi, '$1[REDACTED:cookie]');
  redacted = redacted.replace(/(authorization:\s*)(\S+)/gi, '$1[REDACTED:authorization]');
  redacted = redacted.replace(/(cookie:\s*)(.+)/gi, '$1[REDACTED:cookie]');
  return redacted;
}

export function containsSecret(value: string, secret: string): boolean {
  return secret.length > 0 && value.includes(secret);
}
