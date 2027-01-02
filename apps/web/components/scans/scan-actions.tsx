'use client';

import { useState } from 'react';
import { PauseIcon, PlayIcon } from 'lucide-react';
import { ScanExportButton } from '@/components/scans/scan-export-button';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip } from '@/components/ui/tooltip';
import { toast } from '@/components/ui/toast-manager';
import { errorMessage } from '@/lib/api';
import type { ScanSummary } from '@/lib/api-types';
import { isTerminalScan } from '@/lib/format';
import { AI_SCAN_DISABLED_MESSAGE } from '@/lib/public-demo';
import { downloadReportFile, type ReportFormat } from '@/lib/reports';
import { isActiveScan, isPausableScan } from '@/lib/scan-status';
import { useAiScanEnabled } from '@/lib/use-ai-scan-enabled';
import type { ScanActionMutations } from '@/lib/use-scan-actions';

export function ScanActions({
  scan,
  mutations,
  anotherScanActive,
  scanListPending,
  onCancelRequest,
  onAiRerunRequest,
}: {
  scan: ScanSummary;
  mutations: ScanActionMutations;
  anotherScanActive: boolean;
  scanListPending: boolean;
  onCancelRequest: () => void;
  onAiRerunRequest: () => void;
}) {
  const { rerunMutation, pauseMutation, retryMutation, cancelMutation } = mutations;
  const aiScanEnabled = useAiScanEnabled();
  const aiActionBlocked = scan.mode === 'ai_advanced' && !aiScanEnabled;
  const [reportPending, setReportPending] = useState(false);
  const paused = scan.status === 'paused';
  const actionPending =
    pauseMutation.isPending || cancelMutation.isPending || retryMutation.isPending;

  async function downloadReport(format: ReportFormat) {
    setReportPending(true);
    try {
      await downloadReportFile(scan.id, format);
    } catch (error) {
      toast.add({
        title: 'Unable to download report',
        description: errorMessage(
          error,
          `The ${format.toUpperCase()} report could not be downloaded.`,
        ),
        type: 'error',
      });
    } finally {
      setReportPending(false);
    }
  }

  let pauseButtonIcon = paused ? <PlayIcon /> : <PauseIcon />;
  let pauseButtonLabel = paused ? 'Resume' : 'Pause';
  if (pauseMutation.isPending) {
    pauseButtonIcon = <Spinner />;
    pauseButtonLabel = paused ? 'Resuming…' : 'Pausing…';
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
      {isActiveScan(scan.status) ? (
        <>
          {isPausableScan(scan.status) ? (
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={actionPending}
              onClick={() => pauseMutation.mutate(paused ? 'resume' : 'pause')}
            >
              {pauseButtonIcon}
              {pauseButtonLabel}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="destructive"
            className="w-full sm:w-auto"
            disabled={actionPending || scan.status === 'cancelled'}
            onClick={onCancelRequest}
          >
            {cancelMutation.isPending ? <Spinner /> : null}
            {cancelMutation.isPending ? 'Cancelling…' : 'Cancel Scan'}
          </Button>
        </>
      ) : (
        <>
          <ScanExportButton
            disabled={!isTerminalScan(scan.status)}
            pending={reportPending}
            onExport={(format) => void downloadReport(format)}
          />
          {scan.status === 'failed' ? (
            aiActionBlocked ? (
              <Tooltip content={AI_SCAN_DISABLED_MESSAGE} className="w-full sm:w-auto">
                <Button type="button" className="w-full sm:w-auto" disabled aria-disabled="true">
                  Retry Scan
                </Button>
              </Tooltip>
            ) : (
              <Button
                type="button"
                className="w-full sm:w-auto"
                disabled={retryMutation.isPending}
                onClick={() => retryMutation.mutate()}
              >
                {retryMutation.isPending ? <Spinner /> : null}
                {retryMutation.isPending ? 'Retrying…' : 'Retry Scan'}
              </Button>
            )
          ) : null}
          {aiActionBlocked ? (
            <Tooltip content={AI_SCAN_DISABLED_MESSAGE} className="w-full sm:w-auto">
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                disabled
                aria-disabled="true"
              >
                Scan again
              </Button>
            </Tooltip>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={
                rerunMutation.isPending ||
                retryMutation.isPending ||
                scanListPending ||
                anotherScanActive
              }
              aria-describedby={anotherScanActive ? 'scan-again-blocked' : undefined}
              onClick={() => {
                if (scan.mode === 'ai_advanced') {
                  onAiRerunRequest();
                  return;
                }
                rerunMutation.mutate();
              }}
            >
              {rerunMutation.isPending ? <Spinner /> : null}
              {rerunMutation.isPending ? 'Starting…' : 'Scan again'}
            </Button>
          )}
          {anotherScanActive ? (
            <p id="scan-again-blocked" className="w-full text-xs text-muted-foreground sm:w-auto">
              A scan is already running.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
