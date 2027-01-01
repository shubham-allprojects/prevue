'use client';

import dynamic from 'next/dynamic';
import { DialogSkeleton } from '@/components/loading/dialog-skeleton';

const AiScanConfirmDialog = dynamic(
  () =>
    import('@/components/scans/ai-scan-confirm-dialog').then(
      (module) => module.AiScanConfirmDialog,
    ),
  {
    loading: () => <DialogSkeleton label="Loading AI scan confirmation" wide />,
  },
);
const AiUsageLimitDialog = dynamic(
  () =>
    import('@/components/scans/ai-usage-limit-dialog').then((module) => module.AiUsageLimitDialog),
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

export function ScanDetailDialogs({
  aiConfirmOpen,
  rerunPending,
  onAiConfirmOpenChange,
  onRerun,
  quotaOpen,
  onQuotaOpenChange,
  cancelOpen,
  cancelPending,
  onCancelOpenChange,
  onCancel,
}: {
  aiConfirmOpen: boolean;
  rerunPending: boolean;
  onAiConfirmOpenChange: (open: boolean) => void;
  onRerun: () => void;
  quotaOpen: boolean;
  onQuotaOpenChange: (open: boolean) => void;
  cancelOpen: boolean;
  cancelPending: boolean;
  onCancelOpenChange: (open: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <>
      {aiConfirmOpen ? (
        <AiScanConfirmDialog
          open={aiConfirmOpen}
          pending={rerunPending}
          onOpenChange={onAiConfirmOpenChange}
          onConfirm={onRerun}
        />
      ) : null}
      {quotaOpen ? <AiUsageLimitDialog open={quotaOpen} onOpenChange={onQuotaOpenChange} /> : null}

      {cancelOpen ? (
        <ConfirmDialog
          open={cancelOpen}
          title="Cancel this scan?"
          description="The scan will stop. Problems already found will stay available."
          confirmLabel="Cancel Scan"
          pending={cancelPending}
          pendingLabel="Cancelling…"
          onOpenChange={onCancelOpenChange}
          onConfirm={() => {
            if (!cancelPending) {
              onCancel();
            }
          }}
        />
      ) : null}
    </>
  );
}
