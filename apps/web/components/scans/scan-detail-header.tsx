'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import type { ScanSummary } from '@/lib/api-types';
import { displayScanUrl } from '@/lib/finding-display';
import { formatDateTime } from '@/lib/format';
import { problemCountLabel, scanStatusLabel, scanStatusVariant } from '@/lib/scan-status';
import { useIsClient } from '@/lib/use-is-client';

export function ScanDetailHeader({ scan, children }: { scan: ScanSummary; children: ReactNode }) {
  const datesReady = useIsClient();
  const scanUrl = displayScanUrl(scan.applicationUrl);
  const scanDate = datesReady ? formatDateTime(scan.startedAt ?? scan.createdAt) : '—';

  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="truncate text-xl font-semibold tracking-tight" title={scanUrl}>
            {scanUrl}
          </h1>
          {scan.restoredAt ? <Badge variant="outline">RESTORED</Badge> : null}
          {scan.mode === 'ai_advanced' ? <Badge variant="outline">AI</Badge> : null}
          <Badge variant={scanStatusVariant(scan.status)}>{scanStatusLabel(scan.status)}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {scanDate}
          {scan.problemCount !== undefined ? ` · ${problemCountLabel(scan.problemCount)}` : ''}
        </p>
      </div>
      {children}
    </header>
  );
}
