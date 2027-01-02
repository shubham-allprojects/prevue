import { Badge } from '@/components/ui/badge';
import type { Finding } from '@/lib/api-types';
import {
  displayFindingTitle,
  findingSeverityLabel,
  findingSeverityVariant,
} from '@/lib/finding-display';

export function ScanFindingsList({
  scanId,
  findings,
  onOpenFinding,
}: {
  scanId: string;
  findings: Finding[];
  onOpenFinding: (findingId: string) => void;
}) {
  return (
    <ul className="divide-y divide-border" data-scan-id={scanId}>
      {findings.map((finding) => {
        const title = displayFindingTitle(finding);
        return (
          <li key={finding.id}>
            <button
              type="button"
              className="flex w-full flex-col gap-2 px-4 py-3 text-left hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
              onClick={() => onOpenFinding(finding.id)}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium" title={title}>
                  {title}
                </span>
                {finding.affectedUrl ? (
                  <span
                    className="mt-0.5 block truncate text-sm text-muted-foreground"
                    title={finding.affectedUrl}
                  >
                    {finding.affectedUrl}
                  </span>
                ) : null}
                {(finding.occurrenceCount ?? 1) > 1 ? (
                  <span className="mt-0.5 block text-sm text-muted-foreground">
                    {finding.occurrenceCount} occurrences
                    {(finding.affectedUrls?.length ?? 0) > 1
                      ? ` · ${finding.affectedUrls?.length} URLs`
                      : ''}
                  </span>
                ) : null}
              </span>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Badge variant="outline">
                  {finding.source === 'ai' || finding.module === 'ai'
                    ? 'AI Discovered'
                    : 'Standard Detection'}
                </Badge>
                <Badge variant={findingSeverityVariant(finding.severity)}>
                  {findingSeverityLabel(finding.severity)}
                </Badge>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
