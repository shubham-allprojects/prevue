import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAiQuotaFailure } from '@/lib/ai-quota';
import { apiSend } from '@/lib/api';
import { isScanSummary } from '@/lib/api-guards';
import { findOrCreateApplication } from '@/lib/applications';
import { invalidateScanWorkspace } from '@/lib/query-keys';

export function useStartScan({
  onStarted,
  onQuotaReached,
}: {
  onStarted: () => void;
  onQuotaReached: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ url, mode }: { url: string; mode: 'standard' | 'ai_advanced' }) => {
      const application = await findOrCreateApplication(url);
      return apiSend('/scans', 'POST', isScanSummary, {
        applicationId: application.id,
        mode,
        browser: 'chromium',
      });
    },
    onSuccess: async (scan) => {
      onStarted();
      await invalidateScanWorkspace(queryClient, scan.id);
      router.push(`/scans/${scan.id}`);
    },
    onError: (error) => {
      if (error instanceof Error && isAiQuotaFailure(error.message)) {
        onQuotaReached();
      }
    },
  });
}
