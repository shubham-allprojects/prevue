import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RecycleBinNavLink } from '@/components/layout/recycle-bin-nav-link';
import { mockApi, renderWithQueries } from '@/lib/test-utils';

const route = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function countRequestsInOneMinute(pathname: string) {
  route.pathname = pathname;
  const requests = mockApi(() => ({ body: { total: 3, version: 'v1' } }));
  renderWithQueries(<RecycleBinNavLink />);
  await act(() => vi.advanceTimersByTimeAsync(59_000));
  return requests.length;
}

test('shows the count and does not poll often away from the Recycle Bin', async () => {
  expect(await countRequestsInOneMinute('/')).toBe(1);
  expect(screen.getByRole('link', { name: 'Recycle Bin, 3 recycled scans' })).toBeTruthy();
});

test('polls every five seconds on the Recycle Bin page', async () => {
  expect(await countRequestsInOneMinute('/recycle-bin')).toBe(12);
});
