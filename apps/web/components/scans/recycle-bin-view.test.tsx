import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RecycleBinView } from '@/components/scans/recycle-bin-view';
import { toast } from '@/components/ui/toast-manager';
import { mockApi, recycledScan, renderWithQueries } from '@/lib/test-utils';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(cleanup);

test('confirms a restore and refreshes the list and count once', async () => {
  let recycled = [recycledScan('one'), recycledScan('two')];
  const requests = mockApi((request) => {
    if (request.endsWith('/restore')) {
      const [restored, ...rest] = recycled;
      recycled = rest;
      return { body: restored };
    }
    const count = { total: recycled.length, version: recycled.map((scan) => scan.id).join() };
    return {
      body: request.endsWith('/count') ? count : { items: recycled, page: 1, limit: 10, ...count },
    };
  });
  const addToast = vi.spyOn(toast, 'add');
  renderWithQueries(<RecycleBinView />);
  await screen.findByText('2 recycled scans');
  requests.length = 0;

  fireEvent.click(screen.getAllByRole('button', { name: /^Restore / })[0]);
  await screen.findByText('1 recycled scan');
  await waitFor(() => expect(screen.queryByText('Restoring…')).toBeNull());

  expect(screen.queryByText('https://one.example.com/')).toBeNull();
  expect(addToast).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: 'Scan restored', type: 'success' }),
  );
  expect(requests.toSorted()).toEqual([
    'GET /scans/recycle-bin/count',
    'GET /scans/recycle-bin?page=1&limit=10',
    'POST /scans/one/restore',
  ]);
});
