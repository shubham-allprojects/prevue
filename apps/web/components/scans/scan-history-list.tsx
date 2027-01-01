'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import type { PaginatedScans } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { prefetchScanWorkspace } from '@/lib/scan-cache';
import { completedScanDurationLabel } from '@/lib/scan-duration';
import { problemCountLabel, scanStatusLabel, scanStatusVariant } from '@/lib/scan-status';
import { useIsClient } from '@/lib/use-is-client';

export function ScanHistoryList({ scans }: { scans: PaginatedScans['items'] }) {
  const queryClient = useQueryClient();
  const datesReady = useIsClient();

  return (
    <ul className="divide-y divide-border">
      {scans.map((scan) => {
        const url = scan.applicationUrl ?? 'Scanned application';
        const problemCount = scan.problemCount ?? 0;
        const duration = completedScanDurationLabel(scan);
        return (
          <li key={scan.id}>
            <Link
              href={`/scans/${scan.id}`}
              tabIndex={0}
              prefetch
              onPointerEnter={() => prefetchScanWorkspace(queryClient, scan.id, scan.status)}
              onFocus={() => prefetchScanWorkspace(queryClient, scan.id, scan.status)}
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
                  {duration ? ` · ${duration}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {scan.restoredAt ? <Badge variant="outline">RESTORED</Badge> : null}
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
  );
}
