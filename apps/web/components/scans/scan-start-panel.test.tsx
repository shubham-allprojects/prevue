import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ScanStartPanel } from '@/components/scans/scan-start-panel';
import { mockApi, renderWithQueries } from '@/lib/test-utils';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

function mockOwner(aiScanEnabled: boolean) {
  return mockApi((request) => {
    if (request === 'GET /owner') {
      return {
        body: {
          name: 'Shubham Parab',
          label: 'Owner: Shubham Parab',
          publicDemo: false,
          aiScanEnabled,
        },
      };
    }
    return { body: [] };
  });
}

test('reports an invalid URL without calling the API, and clears it on the next change', () => {
  const requests = mockOwner(false);
  renderWithQueries(<ScanStartPanel />);
  const input = screen.getByLabelText('Application URL');

  fireEvent.click(screen.getByRole('button', { name: 'Standard Scan' }));
  const error = screen.getByRole('alert');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(input.getAttribute('aria-describedby')).toBe(error.id);

  fireEvent.change(input, { target: { value: 'https://example.com' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(requests.filter((request) => request !== 'GET /owner')).toEqual([]);
});

test('keeps AI Advanced Scan visible and disabled, with the warning on the whole card', async () => {
  mockOwner(false);
  renderWithQueries(<ScanStartPanel />);
  await screen.findByRole('button', { name: 'AI Advanced Scan' });
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'AI Advanced Scan' }).hasAttribute('disabled')).toBe(
      true,
    );
  });
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.textContent).toBe(
    'AI Advanced Scan is currently available exclusively during supervised live demonstrations. Please contact the developer for a live demo.',
  );
  expect(tooltip.parentElement?.textContent).toContain('AI Advanced Scan');
  expect(tooltip.parentElement?.textContent).toContain(
    'Includes Standard Scan checks, running them first if needed, then uses AI to look for more issues.',
  );
});

test('enables AI Advanced Scan when the API reports that AI scans are enabled', async () => {
  mockOwner(true);
  renderWithQueries(<ScanStartPanel />);
  await screen.findByRole('button', { name: 'AI Advanced Scan' });
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'AI Advanced Scan' }).hasAttribute('disabled')).toBe(
      false,
    );
  });
  expect(screen.queryByRole('tooltip')).toBeNull();
});
