import assert from 'node:assert/strict';
import { test } from 'vitest';
import { safeHttpUrl } from './scan-url.ts';

const allowed = [
  ['http://example.com/', 'http://example.com/'],
  ['https://example.com/about?a=1&b=2#top', 'https://example.com/about?a=1&b=2#top'],
  ['HTTPS://Example.com/Path', 'https://example.com/Path'],
  ['  https://example.com/  ', 'https://example.com/'],
  ['http://localhost:3000/login', 'http://localhost:3000/login'],
  ['http://192.168.1.10/', 'http://192.168.1.10/'],
  [
    'https://example.com/?next=javascript:alert(1)',
    'https://example.com/?next=javascript:alert(1)',
  ],
];

const unsafe = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  '  javascript:alert(1)',
  'java\nscript:alert(1)',
  'java\tscript:alert(1)',
  '\u0001javascript:alert(1)',
  'javascript://example.com/%0aalert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'file:///C:/Windows/win.ini',
  'blob:https://example.com/1234',
  'ftp://example.com/',
  'mailto:someone@example.com',
];

const invalid = [
  null,
  undefined,
  '',
  '   ',
  'not a url',
  'example.com',
  '/relative/path',
  '//example.com/path',
  'http:example.com',
  'http://',
  'https://exa mple.com/',
  'https://example.com:99999/',
  42,
];

for (const [value, expected] of allowed) {
  test(`allows ${JSON.stringify(value)}`, () => assert.equal(safeHttpUrl(value), expected));
}

for (const value of unsafe) {
  test(`rejects unsafe ${JSON.stringify(value)}`, () => assert.equal(safeHttpUrl(value), null));
}

for (const value of invalid) {
  test(`rejects invalid ${JSON.stringify(value)}`, () => assert.equal(safeHttpUrl(value), null));
}
