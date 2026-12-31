'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SparklesIcon } from 'lucide-react';
import { MainContent } from '@/components/layout/main-content';
import { AiScanConfirmDialog } from '@/components/scan/ai-scan-confirm-dialog';
import { AiUsageLimitDialog, isAiQuotaFailure } from '@/components/scan/ai-usage-limit-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { ListPagination } from '@/components/ui/list-pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { apiGet, apiSend } from '@/lib/api';
import type {
  Application,
  PaginatedResult,
  PaginatedScans,
  RecycledScanSummary,
  ScanDetails,
  ScanSummary,
} from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { invalidateScanWorkspace } from '@/lib/query-keys';
import { applicationNameFromUrl, normalizeScanUrl, urlsMatch } from '@/lib/scan-url';
import { problemCountLabel, scanStatusLabel, scanStatusVariant } from '@/lib/scan-status';
import { useIsClient } from '@/lib/use-is-client';

function friendlyScanError(message: string) {
  const cleaned = message.replace(/^baseUrl:\s*/i, '');
  if (/private or reserved|hostname is not allowed|must not include credentials/i.test(cleaned)) {
    return cleaned;
  }
  if (/url/i.test(cleaned)) {
    return 'Enter a valid URL, such as https://example.com.';
  }
  return cleaned;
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
  const [recyclePage, setRecyclePage] = useState(1);
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const datesReady = useIsClient();

  const scansQuery = useQuery({
    queryKey: ['scans', { page }],
    queryFn: () => apiGet<PaginatedScans>(`/scans?page=${page}&limit=10`),
    placeholderData: keepPreviousData,
    refetchInterval: (current) => (current.state.data?.hasActiveScan ? 2000 : false),
  });
  const recycleBinQuery = useQuery({
    queryKey: ['scans', 'recycle-bin', { page: recyclePage }],
    queryFn: () =>
      apiGet<PaginatedResult<RecycledScanSummary>>(
        `/scans/recycle-bin?page=${recyclePage}&limit=10`,
      ),
    placeholderData: keepPreviousData,
  });

  const scans = scansQuery.data?.items ?? [];
  const totalScans = scansQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalScans / 10));
  if (scansQuery.isSuccess && page > pageCount) {
    setPage(pageCount);
  }

  const scanMutation = useMutation({
    mutationFn: async ({ url, mode }: { url: string; mode: 'standard' | 'ai_advanced' }) => {
      const application = await findOrCreateApplication(url);
      return apiSend<ScanDetails>('/scans', 'POST', { applicationId: application.id, mode });
    },
    onSuccess: async (scan) => {
      setAiConfirmOpen(false);
      await invalidateScanWorkspace(queryClient, scan.id);
      router.push(`/scans/${scan.id}`);
    },
    onError: (error) => {
      if (error instanceof Error && isAiQuotaFailure(error.message)) {
        setQuotaOpen(true);
      }
    },
  });
  const restoreMutation = useMutation({
    mutationFn: (scanId: string) => apiSend<ScanSummary>(`/scans/${scanId}/restore`, 'POST'),
    onSuccess: async (scan) => {
      await invalidateScanWorkspace(queryClient, scan.id);
    },
  });

  function readUrl(): string | null {
    const result = normalizeScanUrl(urlInput);
    if ('error' in result) {
      setUrlError(result.error);
      return null;
    }
    setUrlError(null);
    return result.url;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = readUrl();
    if (url) {
      scanMutation.mutate({ url, mode: 'standard' });
    }
  }

  function startAiScan() {
    const url = readUrl();
    if (url) {
      setAiConfirmOpen(true);
    }
  }

  const historyPending = scansQuery.isPending;
  const historyError = scansQuery.isError;
  const recycledScans = recycleBinQuery.data?.items ?? [];
  const recycledTotal = recycleBinQuery.data?.total ?? 0;
  const recyclePageCount = Math.max(1, Math.ceil(recycledTotal / 10));
  if (recycleBinQuery.isSuccess && recyclePage > recyclePageCount) {
    setRecyclePage(recyclePageCount);
  }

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
        <div className="grid gap-3 sm:grid-cols-2 sm:items-stretch">
          <article className="flex h-full flex-col rounded-xl border border-border bg-surface p-4">
            <div className="flex min-h-6 items-center gap-2">
              <h2 className="text-sm font-medium">Standard Scan</h2>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Runs Prevue&apos;s existing automated checks without using AI.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">Does not consume AI credits.</p>
            <div className="mt-auto pt-4">
              <Button
                type="submit"
                size="lg"
                className="h-11 w-full"
                disabled={scanMutation.isPending}
              >
                {scanMutation.isPending && !aiConfirmOpen ? <Spinner /> : null}
                {scanMutation.isPending && !aiConfirmOpen ? 'Starting scan…' : 'Standard Scan'}
              </Button>
            </div>
          </article>
          <article className="flex h-full flex-col rounded-xl border border-primary/30 bg-surface p-4">
            <div className="flex min-h-6 items-center gap-2">
              <SparklesIcon className="size-4 text-primary" />
              <h2 className="text-sm font-medium">AI Advanced Scan</h2>
              <Badge variant="outline">AI</Badge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Includes Standard Scan checks, running them first if needed, then uses AI to look for
              more issues.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              OpenAI API usage may incur costs. Usage depends on available credits and configured
              limits.
            </p>
            <div className="mt-auto pt-4">
              <Button
                type="button"
                size="lg"
                className="h-11 w-full"
                disabled={scanMutation.isPending}
                onClick={startAiScan}
              >
                {scanMutation.isPending && aiConfirmOpen ? <Spinner /> : null}
                {scanMutation.isPending && aiConfirmOpen ? 'Starting scan…' : 'AI Advanced Scan'}
              </Button>
            </div>
          </article>
        </div>
        <p className="text-xs text-muted-foreground">
          * AI usage depends on available API credits and configured usage limits. Only the
          application owner, Shubham Parab, can manage API billing and purchase credits.
        </p>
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
              scansQuery.error instanceof Error ? scansQuery.error.message : 'The API request failed.'
            }
            action={
              <Button type="button" variant="outline" onClick={() => void scansQuery.refetch()}>
                Retry
              </Button>
            }
          />
        ) : null}
        {scansQuery.isSuccess && (scansQuery.data?.total ?? 0) === 0 ? (
          <p className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted-foreground">
            No scans yet. Enter a URL above to start.
          </p>
        ) : null}
        {scansQuery.isSuccess && scans.length > 0 && !historyPending ? (
          <article className="overflow-hidden rounded-xl border border-border bg-surface">
            <ul className="divide-y divide-border">
              {scans.map((scan) => {
                const url = scan.applicationUrl ?? 'Scanned application';
                const problemCount = scan.problemCount ?? 0;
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
                          {` · ${problemCountLabel(problemCount)}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {scan.mode === 'ai_advanced' ? <Badge variant="outline">AI</Badge> : null}
                        <Badge variant={scanStatusVariant(scan.status)}>
                          {scanStatusLabel(scan.status)}
                        </Badge>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <ListPagination
              page={page}
              pageCount={pageCount}
              rangeStart={totalScans === 0 ? 0 : (page - 1) * 10 + 1}
              rangeEnd={(page - 1) * 10 + scans.length}
              total={totalScans}
              noun="scans"
              onPageChange={setPage}
            />
          </article>
        ) : null}
      </section>

      {recycleBinQuery.isPending ? (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Recycle bin</h2>
          <div className="space-y-2" aria-busy="true" aria-label="Loading recycle bin">
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        </section>
      ) : null}

      {recycleBinQuery.isError ? (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Recycle bin</h2>
          <ErrorState
            title="Unable to load recycle bin"
            description={
              recycleBinQuery.error instanceof Error
                ? recycleBinQuery.error.message
                : 'The API request failed.'
            }
            action={
              <Button type="button" variant="outline" onClick={() => void recycleBinQuery.refetch()}>
                Retry
              </Button>
            }
          />
        </section>
      ) : null}

      {recycleBinQuery.isSuccess && recycledScans.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Recycle bin</h2>
          <p className="text-sm text-muted-foreground">
            These scans were moved out of history. Restore a scan before it expires to keep its
            findings, reports, and evidence.
          </p>
          {restoreMutation.isError ? (
            <p className="text-sm text-destructive" role="alert">
              {restoreMutation.error instanceof Error
                ? restoreMutation.error.message
                : 'The scan could not be restored.'}
            </p>
          ) : null}
          <article className="overflow-hidden rounded-xl border border-border bg-surface">
            <ul className="divide-y divide-border">
              {recycledScans.map((scan) => {
                const url = scan.applicationUrl ?? 'Scanned application';
                return (
                  <li
                    key={scan.id}
                    className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium" title={url}>
                        {url}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {datesReady ? `Removed ${formatDateTime(scan.deletedAt)}` : '—'}
                        {datesReady ? ` · Expires ${formatDateTime(scan.purgeAfter)}` : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={restoreMutation.isPending}
                      onClick={() => restoreMutation.mutate(scan.id)}
                    >
                      {restoreMutation.isPending && restoreMutation.variables === scan.id ? (
                        <Spinner />
                      ) : null}
                      Restore
                    </Button>
                  </li>
                );
              })}
            </ul>
            <ListPagination
              page={recyclePage}
              pageCount={recyclePageCount}
              rangeStart={recycledTotal === 0 ? 0 : (recyclePage - 1) * 10 + 1}
              rangeEnd={(recyclePage - 1) * 10 + recycledScans.length}
              total={recycledTotal}
              noun="recycled scans"
              onPageChange={setRecyclePage}
            />
          </article>
        </section>
      ) : null}

      <AiScanConfirmDialog
        open={aiConfirmOpen}
        pending={scanMutation.isPending}
        onOpenChange={setAiConfirmOpen}
        onConfirm={() => {
          const url = readUrl();
          if (url) {
            scanMutation.mutate({ url, mode: 'ai_advanced' });
          }
        }}
      />
      <AiUsageLimitDialog open={quotaOpen} onOpenChange={setQuotaOpen} />
    </MainContent>
  );
}
