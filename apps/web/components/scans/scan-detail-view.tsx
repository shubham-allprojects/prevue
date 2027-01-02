'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageNav, scanPageNavItems } from '@/components/layout/page-nav';
import { FindingPanelSkeleton } from '@/components/loading/finding-panel-skeleton';
import { ScanDetailBodySkeleton } from '@/components/loading/scan-detail-skeleton';
import { ScanActions } from '@/components/scans/scan-actions';
import { ScanBrowsers } from '@/components/scans/scan-browsers';
import { ScanDetailDialogs } from '@/components/scans/scan-detail-dialogs';
import { ScanDetailHeader } from '@/components/scans/scan-detail-header';
import { ScanFindingsTab } from '@/components/scans/scan-findings-tab';
import { ScanHealthSummary } from '@/components/scans/scan-health-summary';
import { ScanPerformance } from '@/components/scans/scan-performance';
import { ScanNotices } from '@/components/scans/scan-notices';
import { ScanProgress } from '@/components/scans/scan-progress';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { errorMessage } from '@/lib/api';
import {
  closeFindingQuery,
  getFindingQuery,
  openFindingQuery,
  subscribeFindingQuery,
} from '@/lib/finding-query';
import { isAiQuotaFailure } from '@/lib/ai-quota';
import { findingQuery, scanStatusQuery } from '@/lib/queries';
import { scanFindingsInvalidatePredicate } from '@/lib/query-keys';
import { readCachedScanSummary } from '@/lib/scan-cache';
import { isActiveScan } from '@/lib/scan-status';
import { useScanActions } from '@/lib/use-scan-actions';
import { useIsClient } from '@/lib/use-is-client';
import { useScanPageTitle } from '@/lib/use-scan-page-title';

const FindingReviewPanel = dynamic(
  () =>
    import('@/components/findings/finding-review-panel').then(
      (module) => module.FindingReviewPanel,
    ),
  {
    loading: () => <FindingPanelSkeleton />,
  },
);

export function ScanDetailView() {
  const { id: scanId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const [quotaDismissed, setQuotaDismissed] = useState(false);
  const searchParams = useSearchParams();
  const findingIdFromSearch = searchParams.get('finding');
  const selectedFindingId = useSyncExternalStore(
    subscribeFindingQuery,
    getFindingQuery,
    () => findingIdFromSearch,
  );
  const [findingPanelMounted, setFindingPanelMounted] = useState(false);

  if (selectedFindingId && !findingPanelMounted) {
    setFindingPanelMounted(true);
  }

  // Loads the finding while the panel's code is still on its way. The panel reads the same query.
  const { data: finding } = useQuery({
    ...findingQuery(selectedFindingId ?? ''),
    enabled: Boolean(selectedFindingId),
  });

  const scanQuery = useQuery({
    ...scanStatusQuery(scanId),
    placeholderData: readCachedScanSummary(queryClient, scanId),
    refetchOnMount: (query) => (isActiveScan(query.state.data?.status ?? '') ? 'always' : true),
    refetchInterval: (current) =>
      isActiveScan(current.state.data?.status ?? '') || current.state.data?.hasActiveScan === true
        ? 2000
        : false,
  });

  const isClient = useIsClient();
  const scan = isClient ? scanQuery.data : undefined;
  useScanPageTitle({ scan, finding, findingOpen: selectedFindingId !== null });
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
      ]);
    }
  }, [queryClient, scan?.status, scanId]);
  const quotaDetected =
    isAiQuotaFailure(scan?.aiUsage?.stoppedReason) ||
    isAiQuotaFailure(scan?.aiUsage?.currentActivity);
  const quotaVisible = quotaOpen || (quotaDetected && !quotaDismissed);
  const active = scan ? isActiveScan(scan.status) : false;

  function openFinding(findingId: string) {
    setFindingPanelMounted(true);
    openFindingQuery(findingId);
  }

  const mutations = useScanActions({
    scanId,
    scan,
    onQuotaReached: () => setQuotaOpen(true),
    onCancelFinished: () => setCancelOpen(false),
  });

  return (
    <MainContent className="max-w-4xl">
      {selectedFindingId === null ? <PageNav items={scanPageNavItems({ scanId })} /> : null}

      {!isClient || (scanQuery.isPending && !scan) ? <ScanDetailBodySkeleton scanId={scanId} /> : null}

      {isClient && scanQuery.isError && !scan ? (
        <ErrorState
          title="Unable to load scan"
          description={errorMessage(scanQuery.error)}
          action={
            <Button type="button" variant="outline" onClick={() => void scanQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {isClient && scanQuery.isError && scan ? (
        <ErrorState
          title="Unable to update scan"
          description={errorMessage(scanQuery.error)}
          action={
            <Button type="button" variant="outline" onClick={() => void scanQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {scan ? (
        <div className="min-w-0 space-y-5">
          <ScanDetailHeader scan={scan}>
            <ScanActions
              scan={scan}
              mutations={mutations}
              anotherScanActive={scan.hasActiveScan === true}
              scanListPending={scan.hasActiveScan === undefined}
              onCancelRequest={() => setCancelOpen(true)}
              onAiRerunRequest={() => setAiConfirmOpen(true)}
            />
          </ScanDetailHeader>

          <ScanNotices scan={scan} />

          <ScanProgress
            status={scan.status}
            currentStage={scan.currentStage}
            progressPercent={scan.progressPercent}
            estimatedRemainingSeconds={scan.estimatedRemainingSeconds ?? null}
            startedAt={scan.startedAt}
            finishedAt={scan.finishedAt}
            createdAt={scan.createdAt}
            aiUsage={scan.mode === 'ai_advanced' ? scan.aiUsage : null}
            currentBrowser={scan.browsers?.current ?? null}
          />

          <ScanBrowsers scan={scan} />

          <ScanHealthSummary scan={scan} />

          <section className="space-y-3">
            <h2 className="text-sm font-medium">Problems found</h2>
            <ScanFindingsTab
              scanId={scan.id}
              scanActive={active}
              problemCount={scan.problemCount ?? 0}
              onOpenFinding={openFinding}
            />
          </section>

          <ScanPerformance scan={scan} />
        </div>
      ) : null}

      <ScanDetailDialogs
        aiConfirmOpen={aiConfirmOpen}
        rerunPending={mutations.rerunMutation.isPending}
        onAiConfirmOpenChange={setAiConfirmOpen}
        onRerun={() => mutations.rerunMutation.mutate()}
        quotaOpen={quotaVisible}
        onQuotaOpenChange={(open) => {
          setQuotaOpen(open);
          if (!open) {
            setQuotaDismissed(true);
          }
        }}
        cancelOpen={cancelOpen}
        cancelPending={mutations.cancelMutation.isPending}
        onCancelOpenChange={setCancelOpen}
        onCancel={() => mutations.cancelMutation.mutate()}
      />

      {findingPanelMounted || selectedFindingId !== null ? (
        <FindingReviewPanel
          findingId={selectedFindingId}
          scanId={scanId}
          open={selectedFindingId !== null}
          onOpenChange={(open) => {
            if (!open) {
              closeFindingQuery();
            }
          }}
        />
      ) : null}
    </MainContent>
  );
}
