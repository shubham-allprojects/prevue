'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DownloadIcon, PauseIcon, PlayIcon } from 'lucide-react';
import { MainContent } from '@/components/layout/main-content';
import { PageNav, scanPageNavItems } from '@/components/layout/page-nav';
import { DialogSkeleton } from '@/components/loading/dialog-skeleton';
import { FindingPanelSkeleton } from '@/components/loading/finding-panel-skeleton';
import { ScanDetailBodySkeleton } from '@/components/loading/scan-detail-skeleton';
import { ScanFindingsTab } from '@/components/scans/scan-findings-tab';
import { ScanProgress } from '@/components/scans/scan-progress';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast-manager';
import { ApiError, apiGet, apiSend, lifecycleSendTimeoutMs } from '@/lib/api';
import type { Finding, ScanDetails, ScanSummary } from '@/lib/api-types';
import { displayScanUrl } from '@/lib/finding-display';
import {
  closeFindingQuery,
  getFindingQuery,
  openFindingQuery,
  subscribeFindingQuery,
} from '@/lib/finding-query';
import { formatDateTime, isTerminalScan } from '@/lib/format';
import { isAiQuotaFailure } from '@/lib/ai-quota';
import {
  findingQueryKey,
  invalidateScanWorkspace,
  scanFindingFilterOptionsQueryKey,
  scanFindingsInvalidatePredicate,
  scanStatusQueryKey,
  SETTLED_QUERY_STALE_MS,
} from '@/lib/query-keys';
import { downloadReportFile } from '@/lib/reports';
import {
  prefetchFinding,
  prefetchFindingReviewPanel,
  readCachedScanSummary,
} from '@/lib/scan-cache';
import {
  isActiveScan,
  isPausableScan,
  problemCountLabel,
  scanStatusLabel,
  scanStatusVariant,
} from '@/lib/scan-status';
import { useIsClient } from '@/lib/use-is-client';

const AiScanConfirmDialog = dynamic(
  () => import('@/components/scan/ai-scan-confirm-dialog').then((module) => module.AiScanConfirmDialog),
  {
    loading: () => <DialogSkeleton label="Loading AI scan confirmation" wide />,
  },
);
const AiUsageLimitDialog = dynamic(
  () => import('@/components/scan/ai-usage-limit-dialog').then((module) => module.AiUsageLimitDialog),
  {
    loading: () => <DialogSkeleton label="Loading AI usage limit" wide />,
  },
);
const ConfirmDialog = dynamic(
  () => import('@/components/ui/confirm-dialog').then((module) => module.ConfirmDialog),
  {
    loading: () => <DialogSkeleton label="Loading cancel confirmation" />,
  },
);
const FindingReviewPanel = dynamic(
  () => import('@/components/findings/finding-review-panel').then((module) => module.FindingReviewPanel),
  {
    loading: () => <FindingPanelSkeleton />,
  },
);

function pauseUnsupportedMessage(error: unknown, action: 'pause' | 'resume'): string {
  if (error instanceof ApiError && (error.status === 404 || error.status === 405 || error.status === 501)) {
    return action === 'pause'
      ? 'Pause is not available. The scan is still running.'
      : 'Resume is not available. The scan was not resumed.';
  }
  return error instanceof Error ? error.message : 'The API request failed.';
}

export function ScanDetailView({
  scanId,
  initialFindingId = null,
}: {
  scanId: string;
  initialFindingId?: string | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [reportPending, setReportPending] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const [quotaDismissed, setQuotaDismissed] = useState(false);
  const datesReady = useIsClient();
  const searchParams = useSearchParams();
  const findingIdFromSearch = searchParams.get('finding');
  const findingIdFromUrl = useSyncExternalStore(
    subscribeFindingQuery,
    getFindingQuery,
    () => findingIdFromSearch,
  );
  const selectedFindingId = findingIdFromUrl ?? initialFindingId;
  const [findingPanelMounted, setFindingPanelMounted] = useState(false);

  if (selectedFindingId && !findingPanelMounted) {
    setFindingPanelMounted(true);
  }

  useLayoutEffect(() => {
    if (!selectedFindingId) {
      return;
    }
    void prefetchFinding(queryClient, selectedFindingId);
    void prefetchFindingReviewPanel();
  }, [queryClient, selectedFindingId]);

  useQuery({
    queryKey: findingQueryKey(selectedFindingId ?? ''),
    queryFn: ({ signal }) => apiGet<Finding>(`/findings/${selectedFindingId}`, { signal }),
    enabled: Boolean(selectedFindingId),
    staleTime: SETTLED_QUERY_STALE_MS,
  });

  const scanQuery = useQuery({
    queryKey: scanStatusQueryKey(scanId),
    queryFn: ({ signal }) => apiGet<ScanSummary>(`/scans/${scanId}?view=status`, { signal }),
    placeholderData: readCachedScanSummary(queryClient, scanId),
    staleTime: SETTLED_QUERY_STALE_MS,
    refetchOnMount: (query) => (isActiveScan(query.state.data?.status ?? '') ? 'always' : true),
    refetchInterval: (current) => (isActiveScan(current.state.data?.status ?? '') ? 2000 : false),
  });

  const scan = scanQuery.data;
  const previousScanStatus = useRef<string | undefined>(undefined);

  useEffect(() => {
    const status = scan?.status;
    if (!status) {
      return;
    }
    const previous = previousScanStatus.current;
    previousScanStatus.current = status;
    if (previous && isActiveScan(previous) && !isActiveScan(status)) {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['scans'] }),
        queryClient.invalidateQueries({ predicate: scanFindingsInvalidatePredicate(scanId) }),
        queryClient.invalidateQueries({ queryKey: scanFindingFilterOptionsQueryKey(scanId) }),
      ]);
    }
  }, [queryClient, scan?.status, scanId]);
  const quotaDetected =
    isAiQuotaFailure(scan?.aiUsage?.stoppedReason) || isAiQuotaFailure(scan?.aiUsage?.currentActivity);
  const active = scan ? isActiveScan(scan.status) : false;
  const paused = scan?.status === 'paused';
  const scanUrl = displayScanUrl(scan?.applicationUrl);
  const scanDate = scan && datesReady ? formatDateTime(scan.startedAt ?? scan.createdAt) : '—';

  function openFinding(findingId: string) {
    setFindingPanelMounted(true);
    openFindingQuery(findingId);
  }

  function closeFinding() {
    if (window.location.pathname.startsWith(`/scans/${scanId}`)) {
      closeFindingQuery();
      return;
    }
    if (initialFindingId) {
      router.replace(`/scans/${scanId}`);
    }
  }

  const rerunMutation = useMutation({
    mutationFn: () => {
      if (!scan) {
        throw new Error('Scan details are unavailable.');
      }
      return apiSend<ScanDetails>('/scans', 'POST', {
        applicationId: scan.applicationId,
        mode: scan.mode === 'ai_advanced' ? 'ai_advanced' : 'standard',
        ...(scan.status === 'completed' ? { parentScanId: scan.id } : {}),
      });
    },
    onSuccess: async (nextScan) => {
      await invalidateScanWorkspace(queryClient, nextScan.id);
      router.push(`/scans/${nextScan.id}`);
    },
    onError: (error) => {
      if (error instanceof Error && isAiQuotaFailure(error.message)) {
        setQuotaOpen(true);
        return;
      }
      toast.add({
        title: 'Unable to scan again',
        description: error instanceof Error ? error.message : 'The API request failed.',
        type: 'error',
      });
    },
  });

  const pauseMutation = useMutation({
    mutationFn: (action: 'pause' | 'resume') =>
      apiSend<ScanDetails>(`/scans/${scanId}/${action}`, 'POST', undefined, lifecycleSendTimeoutMs()),
    onSuccess: async (nextScan, action) => {
      queryClient.setQueryData(['scan', scanId], {
        ...nextScan,
        applicationUrl: scan?.applicationUrl,
        problemCount: scan?.problemCount,
      });
      await invalidateScanWorkspace(queryClient, scanId);
      if (action === 'pause' && nextScan.status !== 'paused') {
        toast.add({
          title: 'Scan was not paused',
          description: 'The scan status did not change to Paused.',
          type: 'error',
        });
        return;
      }
      if (action === 'resume' && nextScan.status === 'paused') {
        toast.add({
          title: 'Scan was not resumed',
          description: 'The scan is still paused.',
          type: 'error',
        });
        return;
      }
      toast.add({
        title: nextScan.status === 'paused' ? 'Scan paused' : 'Scan resumed',
        description:
          nextScan.status === 'paused'
            ? 'The scan is paused.'
            : 'The scan is running again.',
        type: 'success',
      });
    },
    onError: (error, action) => {
      toast.add({
        title: action === 'pause' ? 'Unable to pause scan' : 'Unable to resume scan',
        description: pauseUnsupportedMessage(error, action),
        type: 'error',
      });
    },
  });

  const retryMutation = useMutation({
    mutationFn: () => apiSend<ScanDetails>(`/scans/${scanId}/retry`, 'POST'),
    onSuccess: async (nextScan) => {
      await invalidateScanWorkspace(queryClient, nextScan.id);
      toast.add({
        title: 'Scan retry started',
        description: 'Prevue is continuing from the last safe checkpoint.',
        type: 'success',
      });
    },
    onError: (error) => {
      toast.add({
        title: 'Unable to retry scan',
        description: error instanceof Error ? error.message : 'The API request failed.',
        type: 'error',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiSend<ScanDetails>(`/scans/${scanId}/cancel`, 'POST', undefined, lifecycleSendTimeoutMs()),
    onSuccess: async (nextScan) => {
      queryClient.setQueryData(['scan', scanId], {
        ...nextScan,
        applicationUrl: scan?.applicationUrl,
        problemCount: scan?.problemCount,
      });
      await invalidateScanWorkspace(queryClient, scanId);
      setCancelOpen(false);
      if (nextScan.status !== 'cancelled') {
        toast.add({
          title: 'Scan was not cancelled',
          description: 'The scan status did not change to Cancelled.',
          type: 'error',
        });
        return;
      }
      toast.add({
        title: 'Scan cancelled',
        description: 'The scan was stopped.',
        type: 'success',
      });
    },
    onError: (error) => {
      toast.add({
        title: 'Unable to cancel scan',
        description: error instanceof Error ? error.message : 'The API request failed.',
        type: 'error',
      });
    },
  });

  const actionPending = pauseMutation.isPending || cancelMutation.isPending || retryMutation.isPending;

  async function downloadReport(format: 'html' | 'json') {
    if (!scan) {
      return;
    }
    setReportPending(true);
    try {
      await downloadReportFile(scan.id, format);
    } catch (error) {
      toast.add({
        title: 'Unable to download report',
        description:
          error instanceof Error ? error.message : `The ${format.toUpperCase()} report could not be downloaded.`,
        type: 'error',
      });
    } finally {
      setReportPending(false);
    }
  }

  return (
    <MainContent className="max-w-4xl">
      {selectedFindingId === null ? <PageNav items={scanPageNavItems({ scanId })} /> : null}

      {scanQuery.isPending && !scan ? <ScanDetailBodySkeleton scanId={scanId} /> : null}

      {scanQuery.isError && !scan ? (
        <ErrorState
          title="Unable to load scan"
          description={
            scanQuery.error instanceof Error ? scanQuery.error.message : 'The API request failed.'
          }
          action={
            <Button type="button" variant="outline" onClick={() => void scanQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {scanQuery.isError && scan ? (
        <ErrorState
          title="Unable to update scan"
          description={
            scanQuery.error instanceof Error ? scanQuery.error.message : 'The API request failed.'
          }
          action={
            <Button type="button" variant="outline" onClick={() => void scanQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {scan ? (
        <div className="min-w-0 space-y-5">
          <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-semibold tracking-tight" title={scanUrl}>
                  {scanUrl}
                </h1>
                {scan.mode === 'ai_advanced' ? <Badge variant="outline">AI</Badge> : null}
                <Badge variant={scanStatusVariant(scan.status)}>{scanStatusLabel(scan.status)}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {scanDate}
                {scan.problemCount !== undefined ? ` · ${problemCountLabel(scan.problemCount)}` : ''}
              </p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
              {active ? (
                <>
                  {isPausableScan(scan.status) ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full sm:w-auto"
                      disabled={actionPending}
                      onClick={() => pauseMutation.mutate(paused ? 'resume' : 'pause')}
                    >
                      {pauseMutation.isPending ? (
                        <Spinner />
                      ) : paused ? (
                        <PlayIcon />
                      ) : (
                        <PauseIcon />
                      )}
                      {pauseMutation.isPending
                        ? paused
                          ? 'Resuming…'
                          : 'Pausing…'
                        : paused
                          ? 'Resume'
                          : 'Pause'}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="destructive"
                    className="w-full sm:w-auto"
                    disabled={actionPending || scan.status === 'cancelled'}
                    onClick={() => setCancelOpen(true)}
                  >
                    {cancelMutation.isPending ? <Spinner /> : null}
                    {cancelMutation.isPending ? 'Cancelling…' : 'Cancel Scan'}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    className="w-full sm:w-auto"
                    disabled={!isTerminalScan(scan.status) || reportPending}
                    onClick={() => void downloadReport('html')}
                  >
                    {reportPending ? <Spinner /> : <DownloadIcon />}
                    {reportPending ? 'Exporting…' : 'Export Fix Report'}
                  </Button>
                  {scan.status === 'failed' ? (
                    <Button
                      type="button"
                      className="w-full sm:w-auto"
                      disabled={retryMutation.isPending}
                      onClick={() => retryMutation.mutate()}
                    >
                      {retryMutation.isPending ? <Spinner /> : null}
                      {retryMutation.isPending ? 'Retrying…' : 'Retry Scan'}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full sm:w-auto"
                    disabled={rerunMutation.isPending || retryMutation.isPending}
                    onClick={() => {
                      if (scan.mode === 'ai_advanced') {
                        setAiConfirmOpen(true);
                        return;
                      }
                      rerunMutation.mutate();
                    }}
                  >
                    {rerunMutation.isPending ? <Spinner /> : null}
                    {rerunMutation.isPending ? 'Starting…' : 'Scan again'}
                  </Button>
                </>
              )}
            </div>
          </header>

          {paused ? (
            <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
              This scan is paused.
            </p>
          ) : null}

          {scan.failureReason ? (
            <ErrorState title="Scan did not complete" description={scan.failureReason} />
          ) : null}

          {scan.aiUsage?.stoppedReason && scan.aiUsage.stoppedReason !== 'cancelled' ? (
            <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
              {scan.aiUsage.currentActivity ??
                'AI exploration stopped. Standard Scan findings remain available.'}
            </p>
          ) : null}

          <ScanProgress
            status={scan.status}
            currentStage={scan.currentStage}
            progressPercent={scan.progressPercent}
            aiUsage={scan.mode === 'ai_advanced' ? scan.aiUsage : null}
          />

          {isTerminalScan(scan.status) ? (
            <p className="text-sm text-muted-foreground">
              Also download as{' '}
              <button
                type="button"
                className="underline-offset-4 hover:underline disabled:opacity-50"
                disabled={reportPending}
                onClick={() => void downloadReport('html')}
              >
                HTML
              </button>
              {' or '}
              <button
                type="button"
                className="underline-offset-4 hover:underline disabled:opacity-50"
                disabled={reportPending}
                onClick={() => void downloadReport('json')}
              >
                JSON
              </button>
              .
            </p>
          ) : null}

          <section className="space-y-3">
            <h2 className="text-sm font-medium">Problems found</h2>
            <ScanFindingsTab
              scanId={scan.id}
              scanActive={active}
              problemCount={scan.problemCount ?? 0}
              onOpenFinding={openFinding}
            />
          </section>
        </div>
      ) : null}

      {aiConfirmOpen ? (
        <AiScanConfirmDialog
          open={aiConfirmOpen}
          pending={rerunMutation.isPending}
          onOpenChange={setAiConfirmOpen}
          onConfirm={() => rerunMutation.mutate()}
        />
      ) : null}
      {quotaOpen || (quotaDetected && !quotaDismissed) ? (
        <AiUsageLimitDialog
          open={quotaOpen || (quotaDetected && !quotaDismissed)}
          onOpenChange={(open) => {
            setQuotaOpen(open);
            if (!open) {
              setQuotaDismissed(true);
            }
          }}
        />
      ) : null}

      {cancelOpen ? (
        <ConfirmDialog
          open={cancelOpen}
          title="Cancel this scan?"
          description="The scan will stop. Problems already found will stay available."
          confirmLabel="Cancel Scan"
          pending={cancelMutation.isPending}
          pendingLabel="Cancelling…"
          onOpenChange={setCancelOpen}
          onConfirm={() => {
            if (!cancelMutation.isPending) {
              cancelMutation.mutate();
            }
          }}
        />
      ) : null}

      {findingPanelMounted || selectedFindingId !== null ? (
        <FindingReviewPanel
          findingId={selectedFindingId}
          scanId={scanId}
          open={selectedFindingId !== null}
          onOpenChange={(open) => {
            if (!open) {
              closeFinding();
            }
          }}
        />
      ) : null}
    </MainContent>
  );
}
