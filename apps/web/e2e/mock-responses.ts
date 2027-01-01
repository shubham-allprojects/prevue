import type { JsonBody, MockResponse } from './mock-types.ts';

export function paginate<T>(
  items: T[],
  search: URLSearchParams,
): { items: T[]; page: number; limit: number; total: number } {
  const page = Math.max(1, Number(search.get('page') ?? '1') || 1);
  const limit = Math.max(1, Number(search.get('limit') ?? '10') || 10);
  const start = (page - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    page,
    limit,
    total: items.length,
  };
}

export function jsonResponse(body: JsonBody, status = 200): MockResponse {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  };
}
