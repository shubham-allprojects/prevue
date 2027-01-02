import { headers } from 'next/headers';
import { dehydrate, QueryClient, type DehydratedState } from '@tanstack/react-query';
import { severityFilterFromParam, severityQueryValue } from '@/lib/finding-list-query';
import { readPageParam } from '@/lib/navigation-context';
import {
  findingFilterOptionsQuery,
  findingQuery,
  recycleBinListQuery,
  scanFindingsQuery,
  scansListQuery,
  scanStatusQuery,
} from '@/lib/queries';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// Moving between pages inside Prevue uses the browser's own cache, so only a full page load
// needs the data to arrive with the page.
async function isPageLoad(): Promise<boolean> {
  const requestHeaders = await headers();
  if (requestHeaders.get('rsc') === '1') {
    return false;
  }
  const mode = requestHeaders.get('sec-fetch-mode');
  return mode === null || mode === 'navigate';
}

function firstValue(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

// A failed request is left out of the result. The browser then loads it and shows any error.
function createPrefetchClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

export async function prefetchScansPage(
  searchParams: SearchParams,
): Promise<DehydratedState | undefined> {
  if (!(await isPageLoad())) {
    return undefined;
  }
  const client = createPrefetchClient();
  await client.prefetchQuery(scansListQuery(readPageParam(firstValue((await searchParams).page))));
  return dehydrate(client);
}

export async function prefetchRecycleBinPage(
  searchParams: SearchParams,
): Promise<DehydratedState | undefined> {
  if (!(await isPageLoad())) {
    return undefined;
  }
  const client = createPrefetchClient();
  const page = readPageParam(firstValue((await searchParams).page));
  await client.prefetchQuery(recycleBinListQuery(page));
  return dehydrate(client);
}

export async function prefetchScanPage(
  params: Promise<{ id: string }>,
  searchParams: SearchParams,
): Promise<DehydratedState | undefined> {
  if (!(await isPageLoad())) {
    return undefined;
  }
  const client = createPrefetchClient();
  const [{ id: scanId }, query] = await Promise.all([params, searchParams]);
  const findingId = firstValue(query.finding);
  await Promise.all([
    client.prefetchQuery(scanStatusQuery(scanId)),
    client.prefetchQuery(findingFilterOptionsQuery(scanId)),
    client.prefetchQuery(
      scanFindingsQuery({
        scanId,
        search: firstValue(query.q) ?? '',
        severity: severityQueryValue(severityFilterFromParam(firstValue(query.severity))),
        page: readPageParam(firstValue(query.page)),
      }),
    ),
    findingId ? client.prefetchQuery(findingQuery(findingId)) : undefined,
  ]);
  return dehydrate(client);
}
