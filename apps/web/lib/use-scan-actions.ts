import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast-manager';
import { isAiQuotaFailure } from '@/lib/ai-quota';
import { ApiError, apiSend, errorMessage, lifecycleSendTimeoutMs } from '@/lib/api';
import { isScanSummary } from '@/lib/api-guards';
import type { ScanSummary } from '@/lib/api-types';
import { invalidateScanWorkspace } from '@/lib/query-keys';

export type ScanActionMutations = ReturnType<typeof useScanActions>;

function pauseUnsupportedMessage(error: unknown, action: 'pause' | 'resume'): string {
  if (
    error instanceof ApiError &&
    (error.status === 404 || error.status === 405 || error.status === 501)
  ) {
    return action === 'pause'
      ? 'Pause is not available. The scan is still running.'
      : 'Resume is not available. The scan was not resumed.';
  }
  return errorMessage(error);
}

export function useScanActions({
  scanId,
  scan,
  onQuotaReached,
  onCancelFinished,
}: {
  scanId: string;
  scan: ScanSummary | undefined;
  onQuotaReached: () => void;
  onCancelFinished: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const rerunMutation = useMutation({
    mutationFn: () => {
      if (!scan) {
        throw new Error('Scan details are unavailable.');
      }
      return apiSend('/scans', 'POST', isScanSummary, {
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
        onQuotaReached();
        return;
      }
      toast.add({
        title: 'Unable to scan again',
        description:
          error instanceof ApiError && error.status === 409
            ? 'A scan is already running. Wait for it to finish, then try again.'
            : errorMessage(error),
        type: 'error',
      });
    },
  });

  const pauseMutation = useMutation({
    mutationFn: (action: 'pause' | 'resume') =>
      apiSend(
        `/scans/${scanId}/${action}`,
        'POST',
        isScanSummary,
        undefined,
        lifecycleSendTimeoutMs(),
      ),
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
          nextScan.status === 'paused' ? 'The scan is paused.' : 'The scan is running again.',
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
    mutationFn: () => apiSend(`/scans/${scanId}/retry`, 'POST', isScanSummary),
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
        description: errorMessage(error),
        type: 'error',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiSend(
        `/scans/${scanId}/cancel`,
        'POST',
        isScanSummary,
        undefined,
        lifecycleSendTimeoutMs(),
      ),
    onSuccess: async (nextScan) => {
      queryClient.setQueryData(['scan', scanId], {
        ...nextScan,
        applicationUrl: scan?.applicationUrl,
        problemCount: scan?.problemCount,
      });
      await invalidateScanWorkspace(queryClient, scanId);
      onCancelFinished();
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
        description: errorMessage(error),
        type: 'error',
      });
    },
  });

  return { rerunMutation, pauseMutation, retryMutation, cancelMutation };
}
