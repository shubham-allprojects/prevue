import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import type { RecycledScanSummary } from '@/lib/api-types';

export function renderWithQueries(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** Replaces fetch. Each request is answered by `respond` and recorded as "METHOD /path". */
export function mockApi(respond: (request: string) => { status?: number; body: unknown }) {
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const request = `${init?.method ?? 'GET'} ${url.replace(/^\/backend/, '')}`;
    requests.push(request);
    const { status = 200, body } = respond(request);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  return requests;
}

export function recycledScan(id: string): RecycledScanSummary {
  return {
    id,
    applicationId: 'app-1',
    applicationUrl: `https://${id}.example.com/`,
    status: 'completed',
    currentStage: 'completed',
    progressPercent: 100,
    failureReason: null,
    startedAt: '2026-12-31T10:00:00.000Z',
    finishedAt: '2026-12-31T10:05:00.000Z',
    createdAt: '2026-12-31T10:00:00.000Z',
    updatedAt: '2026-12-31T10:05:00.000Z',
    deletedAt: '2026-12-31T11:00:00.000Z',
    purgeAfter: '2999-01-01T00:00:00.000Z',
    restorable: true,
  };
}
