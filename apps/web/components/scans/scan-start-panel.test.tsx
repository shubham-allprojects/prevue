import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ScanStartPanel } from '@/components/scans/scan-start-panel';
import { mockApi, renderWithQueries } from '@/lib/test-utils';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

test('reports an invalid URL without calling the API, and clears it on the next change', () => {
  const requests = mockApi(() => ({ body: [] }));
  renderWithQueries(<ScanStartPanel />);
  const input = screen.getByLabelText('Application URL');

  fireEvent.click(screen.getByRole('button', { name: 'Standard Scan' }));
  const error = screen.getByRole('alert');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(input.getAttribute('aria-describedby')).toBe(error.id);

  fireEvent.change(input, { target: { value: 'https://example.com' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(requests).toEqual([]);
});
