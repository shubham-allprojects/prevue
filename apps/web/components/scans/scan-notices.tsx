import { ErrorState } from '@/components/ui/error-state';
import type { ScanSummary } from '@/lib/api-types';
import { compactFailureReason } from '@/lib/compact-failure-reason';

export function ScanNotices({ scan }: { scan: ScanSummary }) {
  return (
    <>
      {scan.status === 'paused' ? (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          This scan is paused.
        </p>
      ) : null}

      {scan.failureReason ? (
        <ErrorState
          title="Scan did not complete"
          description={compactFailureReason(scan.failureReason)}
        />
      ) : null}

      {scan.aiUsage?.stoppedReason && scan.aiUsage.stoppedReason !== 'cancelled' ? (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
          {scan.aiUsage.currentActivity ??
            'AI exploration stopped. Standard Scan findings remain available.'}
        </p>
      ) : null}
    </>
  );
}
