import { expect, test } from 'vitest';
import { displayFindingText, displayFindingTitle } from '@/lib/finding-display';

const scanId = 'cmydc4pd4000084r65eggllcr';
const affectedUrl = `http://localhost:3100/scans/${scanId}`;

test('keeps a recorded URL when the title already contains the scan id', () => {
  expect(
    displayFindingTitle({
      title: `console.error failed for ${affectedUrl}.`,
      affectedUrl,
    }),
  ).toBe(`console.error on ${affectedUrl}.`);
});

test('keeps hyphenated path parts inside a recorded URL', () => {
  expect(
    displayFindingTitle({
      title: 'console.error failed for http://localhost:3100/scans/fake-bin-01.',
      affectedUrl: 'http://localhost:3100/scans/fake-bin-01',
    }),
  ).toBe('console.error on http://localhost:3100/scans/fake-bin-01.');
});

test('still replaces a bare internal id with the affected URL', () => {
  expect(
    displayFindingTitle({
      title: `console.error failed for ${scanId}.`,
      affectedUrl,
    }),
  ).toBe(`console.error on ${affectedUrl}.`);
});

test('does not rewrite URLs inside finding details', () => {
  expect(
    displayFindingText(`Open ${affectedUrl}`, {
      affectedUrl,
    }),
  ).toBe(`Open ${affectedUrl}`);
});

test('does not rewrite CSP hashes inside finding details', () => {
  const hash = "hash ('sha256-+2CzKwle/NJ0UvucUOLdugo4JHh0ey6H2Nd6GiSF5V4=')";
  expect(displayFindingText(hash, { affectedUrl })).toBe(hash);
});

test('drops a leftover recorded-fact label after a screenshot path is removed', () => {
  expect(
    displayFindingText(
      'A persistence request failed. Recorded fact: Screenshot stored at scan/page.png.',
      { affectedUrl },
    ),
  ).toBe('A persistence request failed.');
});
