import { expect, test } from 'vitest';
import {
  remainingTimeLabel,
  showsCalculatingRemainingTime,
  syncRemainingDisplay,
  tickRemainingDisplay,
} from '@/lib/scan-remaining-time';

test('does not raise a visible countdown when a later estimate is larger', () => {
  const current = { mode: 'countdown' as const, seconds: 12 };
  expect(syncRemainingDisplay(current, 40)).toEqual(current);
  expect(syncRemainingDisplay(current, 8)).toEqual({ mode: 'countdown', seconds: 8 });
});

test('shows extra time after the countdown is exhausted', () => {
  expect(tickRemainingDisplay({ mode: 'countdown', seconds: 1 }, true)).toEqual({
    mode: 'extra',
    seconds: 0,
  });
  expect(remainingTimeLabel({ mode: 'extra', seconds: 12 })).toBe('Extra time: 00:12');
});

test('keeps remaining time unavailable when no estimate exists', () => {
  expect(remainingTimeLabel(null)).toBe('Remaining time unavailable for this scan.');
  expect(syncRemainingDisplay({ mode: 'unavailable' }, null)).toEqual({ mode: 'unavailable' });
});

test('adopts the first estimate after remaining time was unavailable', () => {
  expect(syncRemainingDisplay({ mode: 'unavailable' }, 180)).toEqual({
    mode: 'countdown',
    seconds: 180,
  });
  expect(remainingTimeLabel({ mode: 'countdown', seconds: 180 })).toBe(
    'Estimated time remaining: 03:00',
  );
});

test('shows calculating while the first remaining-time estimate is still pending', () => {
  expect(showsCalculatingRemainingTime({ mode: 'unavailable' }, 'queued', false)).toBe(true);
  expect(showsCalculatingRemainingTime({ mode: 'unavailable' }, 'running', false)).toBe(true);
  expect(showsCalculatingRemainingTime({ mode: 'unavailable' }, 'running', true)).toBe(false);
  expect(showsCalculatingRemainingTime({ mode: 'countdown', seconds: 90 }, 'running', false)).toBe(
    false,
  );
});
