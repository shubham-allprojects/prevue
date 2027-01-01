// Patterns that raise a security finding. Redaction below is deliberately broader.
// Values that Prevue already redacted never count as a detected secret.
const SECRET_PATTERNS: Array<{ kind: string; pattern: RegExp }> = [
  {
    kind: 'private_key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { kind: 'aws_access_key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    kind: 'credential',
    pattern:
      /(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["']?(?!\[REDACTED)[^\s"'&,;]{4,}/gi,
  },
];

export const REDACTED_PREFIX = '[REDACTED';
const MASK = `${REDACTED_PREFIX}:credential]`;

const SECRET_KEY =
  /password|passwd|passphrase|passcode|secret(?!ary)|apikey|accesskey|privatekey|signingkey|encryptionkey|(?:tokens?|pwd|jwt|otp)$/;
const SECRET_KEY_NAMES = new Set([
  'pass',
  'sid',
  'sessionid',
  'connectsid',
  'phpsessid',
  'jsessionid',
]);
const HEADER_KEY_NAMES = new Set(['authorization', 'proxyauthorization', 'cookie', 'setcookie']);
// Keys such as passwordPolicy or tokenType describe a secret without containing one.
const DESCRIPTIVE_KEY =
  /(?:url|uri|endpoint|policy|required|rules?|length|label|strength|expiry|expires|expiresin|expiresat|expiration|type|count|limit|name|present|valid|enabled|missing)$/;

const QUOTE = String.raw`\\*["']|&quot;|&#34;|&#39;|&#x27;`;
const OPENING_QUOTE = new RegExp(QUOTE, 'y');
const QUOTED_KEY = new RegExp(String.raw`(${QUOTE})([A-Za-z0-9_.$ -]{1,64})\1\s*:\s*`, 'g');
const PLAIN_KEY = /(?<![\w.%-])([A-Za-z_%][\w.%-]{0,63})\]?\s*([:=])\s*/g;
const PLAIN_VALUE = /"[^"]*"|'[^']*'|[^\s"'&,;<>]+/y;
const LITERAL = /^(?:true|false|null|undefined)$/i;
const FULLY_REDACTED = new RegExp(String.raw`^(?:${QUOTE})(?:\w+ )?\[REDACTED:\w+\](?:${QUOTE})$`);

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
    const checkId =
      item.kind === 'private_key' ? 'sec.sensitive.private_key' : 'sec.sensitive.credential';
    const key = `${checkId}:${item.kind}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    matches.push({ kind: item.kind, checkId });
  }
  return matches;
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (DESCRIPTIVE_KEY.test(normalized)) {
    return false;
  }
  return (
    HEADER_KEY_NAMES.has(normalized) ||
    SECRET_KEY_NAMES.has(normalized) ||
    SECRET_KEY.test(normalized)
  );
}

// Redacts free text: JSON fragments, form data, headers, HTML and visible page text.
export function redactSecrets(value: string): string {
  if (value.length === 0) {
    return value;
  }
  let redacted = redactKnownFormats(value);
  redacted = redactQuotedKeys(redacted);
  redacted = redactHtmlFields(redacted);
  redacted = redactHeaderLines(redacted);
  redacted = redactPlainKeys(redacted);
  return redactLabelledValues(redacted);
}

// Truncating first could cut a secret into a fragment that no longer matches.
export function redactAndTruncate(value: string, limit: number): string {
  return redactSecrets(value.slice(0, limit + 4096)).slice(0, limit);
}

// Redacts a structured payload by key and by content, and keeps its shape.
export function redactValue<T>(value: T): T {
  return redactNode(value, false) as T;
}

export function containsSecret(value: string, secret: string): boolean {
  return secret.length > 0 && value.includes(secret);
}

function normalizeKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/%5[bd]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function redactNode(value: unknown, sensitive: boolean): unknown {
  if (typeof value === 'string') {
    if (!sensitive) {
      return redactSecrets(value);
    }
    return value === '' || value.startsWith(REDACTED_PREFIX) ? value : MASK;
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return sensitive ? MASK : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactNode(item, sensitive));
  }
  if (!isPlainObject(value)) {
    return value;
  }

  // Form fields and HAR headers are often stored as { name: 'password', value: '...' }.
  const label = [value.name, value.key, value.field].find(
    (item): item is string => typeof item === 'string',
  );
  const labelled = label !== undefined && isSensitiveKey(label);
  const redacted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    // Token counts such as { total_tokens: 120 } are usage data.
    const usageCount = typeof child === 'number' && normalizeKey(key).endsWith('tokens');
    const childSensitive =
      sensitive || (isSensitiveKey(key) && !usageCount) || (labelled && key === 'value');
    redacted[key] = redactNode(child, childSensitive);
  }
  return redacted;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function redactKnownFormats(value: string): string {
  return value
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
      `${REDACTED_PREFIX}:private_key]`,
    )
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, `${REDACTED_PREFIX}:aws_access_key]`)
    .replace(
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?/g,
      `${REDACTED_PREFIX}:jwt]`,
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|[spr]k_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,})/g,
      MASK,
    )
    .replace(
      /\b(Bearer)\s+(?=[\w.~+/=-]*\d|[\w.~+/=-]{20})[\w.~+/=-]{8,}/g,
      `$1 ${REDACTED_PREFIX}:authorization]`,
    )
    .replace(
      /(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@"'<>]{0,256}:)[^\s/@"'<>]{1,256}@/gi,
      `$1${MASK}@`,
    );
}

function redactQuotedKeys(text: string): string {
  let output = '';
  let position = 0;
  QUOTED_KEY.lastIndex = 0;
  for (let match = QUOTED_KEY.exec(text); match !== null; match = QUOTED_KEY.exec(text)) {
    const quote = match[1] ?? '"';
    if (!isSensitiveKey(match[2] ?? '')) {
      // The closing quote of a value can also open the next key.
      QUOTED_KEY.lastIndex = match.index + quote.length;
      continue;
    }
    const start = match.index + match[0].length;
    const end = endOfValue(text, start);
    const raw = text.slice(start, end);
    const keep =
      raw.length === 0 || LITERAL.test(raw) || FULLY_REDACTED.test(raw) || raw === quote + quote;
    output += text.slice(position, start) + (keep ? raw : `${quote}${MASK}${quote}`);
    position = end;
    QUOTED_KEY.lastIndex = Math.max(end, match.index + 1);
  }
  return output + text.slice(position);
}

// Returns the index after a JSON value that starts at `start`, including escaped and truncated JSON.
function endOfValue(text: string, start: number): number {
  const first = text[start];
  if (first === '[' || first === '{') {
    let depth = 0;
    let index = start;
    while (index < text.length) {
      const character = text[index];
      if (character === '[' || character === '{') {
        depth += 1;
        index += 1;
      } else if (character === ']' || character === '}') {
        depth -= 1;
        index += 1;
        if (depth === 0) {
          return index;
        }
      } else {
        const next = endOfString(text, index);
        index = next ?? index + 1;
      }
    }
    return text.length;
  }

  const stringEnd = endOfString(text, start);
  if (stringEnd !== null) {
    return stringEnd;
  }
  let index = start;
  while (index < text.length && !/[\s,}\]&<]/.test(text[index] ?? '')) {
    index += 1;
  }
  return index;
}

function endOfString(text: string, start: number): number | null {
  OPENING_QUOTE.lastIndex = start;
  const opening = OPENING_QUOTE.exec(text)?.[0];
  if (opening === undefined) {
    return null;
  }
  if (opening.startsWith('&')) {
    const end = text.indexOf(opening, start + opening.length);
    return end === -1 ? text.length : end + opening.length;
  }

  // JSON nested inside a JSON string escapes its quotes, so depth is the number of backslashes.
  // A quote closes the value only when its backslashes match that depth.
  const character = opening.at(-1) ?? '"';
  const depth = opening.length - 1;
  const cycle = 2 * (depth + 1);
  let index = start + opening.length;
  while (index < text.length) {
    const quote = text.indexOf(character, index);
    if (quote === -1) {
      return text.length;
    }
    let backslashes = 0;
    while (quote - 1 - backslashes >= index && text[quote - 1 - backslashes] === '\\') {
      backslashes += 1;
    }
    if (backslashes % cycle === depth) {
      return quote + 1;
    }
    index = quote + 1;
  }
  return text.length;
}

function redactHtmlFields(text: string): string {
  return text.replace(/<(?:input|meta|button|textarea)\b[^>]{0,4000}>/gi, (tag) => {
    const attributes = [
      ...tag.matchAll(/\b(type|name|id|property|autocomplete)\s*=\s*["']?([^\s"'>]+)/gi),
    ];
    const sensitive = attributes.some(([, attribute, value]) => {
      if (attribute?.toLowerCase() === 'type') {
        return value?.toLowerCase() === 'password';
      }
      return (
        /^(?:current-password|new-password|one-time-code)$/i.test(value ?? '') ||
        isSensitiveKey(value ?? '')
      );
    });
    return sensitive
      ? tag.replace(/(\b(?:value|content)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi, `$1"${MASK}"`)
      : tag;
  });
}

function redactHeaderLines(text: string): string {
  return text
    .replace(
      /\b((?:proxy-)?authorization\]?\s*[:=]\s*)(?:(bearer|basic|token|apikey|negotiate|ntlm)\s+)?(?!\[REDACTED)(?:digest\s+[^\r\n]+|[^\s"',;<>&]+)/gi,
      (_match, prefix: string, scheme: string | undefined) =>
        `${prefix}${scheme === undefined ? '' : `${scheme} `}${REDACTED_PREFIX}:authorization]`,
    )
    .replace(
      /\b(set-)?cookie:\s*[^=;\s"']+=[^;\s"']*(?:;\s*[^=;\s"']+=[^;\s"']*)*/gi,
      (header, setCookie: string | undefined) => {
        const pattern = setCookie === undefined ? /([^=;\s]+=)[^;\s]*/g : /([^=;\s]+=)[^;\s]*/;
        return header.replace(pattern, `$1${REDACTED_PREFIX}:cookie]`);
      },
    );
}

function redactPlainKeys(text: string): string {
  let output = '';
  let position = 0;
  PLAIN_KEY.lastIndex = 0;
  for (let match = PLAIN_KEY.exec(text); match !== null; match = PLAIN_KEY.exec(text)) {
    const key = match[1] ?? '';
    const separator = match[2];
    if (!isSensitiveKey(key) || (HEADER_KEY_NAMES.has(normalizeKey(key)) && separator === ':')) {
      continue;
    }
    const start = match.index + match[0].length;
    PLAIN_VALUE.lastIndex = start;
    const raw = PLAIN_VALUE.exec(text)?.[0];
    // Short values after a colon are usually prose, for example "Password: ***".
    if (
      raw === undefined ||
      raw.startsWith(REDACTED_PREFIX) ||
      LITERAL.test(raw) ||
      raw === '""' ||
      raw === "''" ||
      (separator === ':' && raw.length < 4)
    ) {
      continue;
    }
    const quote = raw.startsWith('"') || raw.startsWith("'") ? raw.charAt(0) : '';
    output += `${text.slice(position, start)}${quote}${MASK}${quote}`;
    position = start + raw.length;
    PLAIN_KEY.lastIndex = position;
  }
  return output + text.slice(position);
}

const SECRET_LABEL = String.raw`(?:api|access|secret|private|client|auth|refresh|session|bearer|security|recovery)[ _-](?:key|token|secret|code)`;
const LABEL_WITH_SEPARATOR = new RegExp(
  String.raw`\b(${SECRET_LABEL}\s*[:=]\s*)(?!\[REDACTED)["']?[^\s"'<>,;]{4,}["']?`,
  'gi',
);
const LABEL_THEN_VALUE = new RegExp(
  String.raw`\b((?:${SECRET_LABEL}|password|passcode|passphrase|token|secret)\s+(?:is\s+)?)(?!\[REDACTED|https?:)(?=[^\s"'<>,;]*\d)(?=[^\s"'<>,;]*[A-Za-z])[^\s"'<>,;]{8,}`,
  'gi',
);

// Visible page text such as "API key: abc123" or "Temporary password Xk29dkQ1".
function redactLabelledValues(text: string): string {
  return text.replace(LABEL_WITH_SEPARATOR, `$1${MASK}`).replace(LABEL_THEN_VALUE, `$1${MASK}`);
}
