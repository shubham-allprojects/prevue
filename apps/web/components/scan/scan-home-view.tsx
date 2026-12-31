'use client';

import { FormEvent, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { ListPagination, paginate } from '@/components/ui/list-pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { apiGet, apiSend } from '@/lib/api';
import type { Application, Finding, ScanDetails, ScanSummary } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { invalidateScanWorkspace } from '@/lib/query-keys';
import { applicationNameFromUrl, normalizeScanUrl, urlsMatch } from '@/lib/scan-url';
import {
  isActiveScan,
  problemCountLabel,
  scanStatusLabel,
  scanStatusVariant,
} from '@/lib/scan-status';
import { useIsClient } from '@/lib/use-is-client';

function friendlyScanError(message: string) {
  if (/url/i.test(message)) {
    return 'Enter a valid URL, such as https://example.com.';
  }
  return message;
}

async function findOrCreateApplication(url: string): Promise<Application> {
  const applications = await apiGet<Application[]>('/applications');
  const existing = applications.find((application) => urlsMatch(application.baseUrl, url));
  if (existing) {
    return existing;
  }

  try {
    return await apiSend<Application>('/applications', 'POST', {
      name: applicationNameFromUrl(url),
      baseUrl: url,
    });
  } catch (error) {
    const refreshed = await apiGet<Application[]>('/applications');
    const created = refreshed.find((application) => urlsMatch(application.baseUrl, url));
    if (created) {
      return created;
    }
    throw error;
  }
}

export function ScanHomeView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const datesReady = useIsClient();

  const scansQuery = useQuery({
    queryKey: ['scans'],
    queryFn: () => apiGet<ScanSummary[]>('/scans'),
    refetchInterval: (current) =>
      current.state.data?.some((scan) => isActiveScan(scan.status)) ? 2000 : false,
  });
  const applicationsQuery = useQuery({
    queryKey: ['applications'],
    queryFn: () => apiGet<Application[]>('/applications'),
  });
  const findingsQuery = useQuery({
    queryKey: ['findings'],
    queryFn: () => apiGet<Finding[]>('/findings'),
    refetchInterval: () =>
      scansQuery.data?.some((scan) => isActiveScan(scan.status)) ? 2000 : false,
  });

  const applications = useMemo(
    () => new Map((applicationsQuery.data ?? []).map((item) => [item.id, item])),
    [applicationsQuery.data],
  );
  const problemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const finding of findingsQuery.data ?? []) {
      counts.set(finding.scanId, (counts.get(finding.scanId) ?? 0) + 1);
    }
    return counts;
  }, [findingsQuery.data]);
  const scans = scansQuery.data ?? [];
  const paged = paginate(scans, page);
  if (page !== paged.currentPage) {
    setPage(paged.currentPage);
  }

  const scanMutation = useMutation({
    mutationFn: async (url: string) => {
      const application = await findOrCreateApplication(url);
      return apiSend<ScanDetails>('/scans', 'POST', { applicationId: application.id });
    },
    onSuccess: async (scan) => {
      await invalidateScanWorkspace(queryClient, scan.id);
      router.push(`/scans/${scan.id}`);
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = normalizeScanUrl(urlInput);
    if ('error' in result) {
      setUrlError(result.error);
      return;
    }
    setUrlError(null);
    scanMutation.mutate(result.url);
  }

  const historyPending =
    scansQuery.isPending || applicationsQuery.isPending || findingsQuery.isPending;
  const historyError = scansQuery.isError || applicationsQuery.isError;

  return (
    <MainContent className="max-w-3xl gap-8 py-8">
      <section className="space-y-3 text-center sm:text-left">
        <h1 className="text-2xl font-semibold tracking-tight">Scan an application</h1>
        <p className="text-sm text-muted-foreground">
          Enter a website URL. Prevue will scan it and show any problems it finds.
        </p>
      </section>

      <form className="space-y-3" onSubmit={onSubmit} noValidate>
        <label className="block space-y-2">
          <span className="text-sm font-medium">Application URL</span>
          <Input
            value={urlInput}
            onChange={(event) => {
              setUrlInput(event.target.value);
              if (urlError) {
                setUrlError(null);
              }
            }}
            placeholder="https://example.com"
            inputMode="url"
            autoComplete="url"
            aria-invalid={urlError ? true : undefined}
            aria-describedby={urlError ? 'scan-url-error' : undefined}
            className="h-11 text-base"
            disabled={scanMutation.isPending}
          />
        </label>
        {urlError ? (
          <p id="scan-url-error" className="text-sm text-destructive" role="alert">
            {urlError}
          </p>
        ) : null}
        {scanMutation.isError ? (
          <p className="text-sm text-destructive" role="alert">
            {scanMutation.error instanceof Error
              ? friendlyScanError(scanMutation.error.message)
              : 'The scan could not be started.'}
          </p>
        ) : null}
        <Button
          type="submit"
          size="lg"
          className="h-11 w-full sm:w-auto"
          disabled={scanMutation.isPending}
        >
          {scanMutation.isPending ? <Spinner /> : null}
          {scanMutation.isPending ? 'Starting scan…' : 'Scan Application'}
        </Button>
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Previous scans</h2>
        {historyPending ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : null}
        {historyError ? (
          <ErrorState
            title="Unable to load previous scans"
            description={
              (scansQuery.error ?? applicationsQuery.error) instanceof Error
                ? ((scansQuery.error ?? applicationsQuery.error) as Error).message
                : 'The API request failed.'
            }
            action={
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void scansQuery.refetch();
                  void applicationsQuery.refetch();
                  void findingsQuery.refetch();
                }}
              >
                Retry
              </Button>
            }
          />
        ) : null}
        {scansQuery.isSuccess && applicationsQuery.isSuccess && scans.length === 0 ? (
          <p className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted-foreground">
            No scans yet. Enter a URL above to start.
          </p>
        ) : null}
        {scansQuery.isSuccess && applicationsQuery.isSuccess && scans.length > 0 && !historyPending ? (
          <article className="overflow-hidden rounded-xl border border-border bg-surface">
            <ul className="divide-y divide-border">
              {paged.rows.map((scan) => {
                const url = applications.get(scan.applicationId)?.baseUrl ?? 'Scanned application';
                const problemCount = findingsQuery.isSuccess
                  ? (problemCounts.get(scan.id) ?? 0)
                  : null;
                return (
                  <li key={scan.id}>
                    <Link
                      href={`/scans/${scan.id}`}
                      className="flex flex-col gap-2 px-4 py-3 outline-none hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium" title={url}>
                          {url}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {datesReady
                            ? formatDateTime(scan.finishedAt ?? scan.startedAt ?? scan.createdAt)
                            : '—'}
                          {problemCount !== null ? ` · ${problemCountLabel(problemCount)}` : ''}
                        </p>
                      </div>
                      <Badge variant={scanStatusVariant(scan.status)}>
                        {scanStatusLabel(scan.status)}
                      </Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <ListPagination
              page={paged.currentPage}
              pageCount={paged.pageCount}
              rangeStart={paged.rangeStart}
              rangeEnd={paged.rangeEnd}
              total={scans.length}
              noun="scans"
              onPageChange={setPage}
            />
          </article>
        ) : null}
      </section>
    </MainContent>
  );
}
