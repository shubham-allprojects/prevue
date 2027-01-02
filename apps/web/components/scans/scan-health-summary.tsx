import { Badge } from '@/components/ui/badge';
import type { ScanSummary } from '@/lib/api-types';
import { compactFailureReason } from '@/lib/compact-failure-reason';

export function ScanHealthSummary({ scan }: { scan: ScanSummary }) {
  const health = scan.health;
  if (scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused') {
    return null;
  }
  if (!health) {
    return (
      <p className="text-sm text-muted-foreground">
        Scan health is unavailable for this scan result.
      </p>
    );
  }
  if (!health.available || !health.label) {
    return (
      <p className="text-sm text-muted-foreground">{compactFailureReason(health.explanation)}</p>
    );
  }

  return (
    <section
      className="rounded-xl border border-border bg-surface p-4"
      aria-labelledby="scan-health"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="scan-health" className="text-sm font-medium">
          Scan health
        </h2>
        <Badge variant={healthVariant(health.state)}>{health.label}</Badge>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{health.explanation}</p>
    </section>
  );
}

function healthVariant(state: NonNullable<ScanSummary['health']>['state']) {
  if (state === 'critical_issues_found') return 'destructive' as const;
  if (state === 'issues_found') return 'warning' as const;
  if (state === 'looks_good') return 'success' as const;
  return 'secondary' as const;
}
