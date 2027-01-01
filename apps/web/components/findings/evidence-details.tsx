import type { FindingEvidence } from '@/lib/api-types';
import { formatBytes, formatContentType, typeLabel } from '@/lib/evidence-display';
import { formatDateTime } from '@/lib/format';
import { useIsClient } from '@/lib/use-is-client';

export function EvidenceDetails({
  selected,
  dimensions,
}: {
  selected: FindingEvidence | null;
  dimensions: string;
}) {
  const datesReady = useIsClient();

  return (
    <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
      <h4 className="mb-3 text-sm font-medium">Evidence Details</h4>
      {selected ? (
        <dl className="space-y-3 text-sm">
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted-foreground">File Type</dt>
            <dd className="text-right">
              {formatContentType(selected.contentType)}
              <span className="block text-xs text-muted-foreground">
                {typeLabel(selected.type)}
              </span>
            </dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted-foreground">File Size</dt>
            <dd>{formatBytes(selected.byteSize)}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted-foreground">Dimensions</dt>
            <dd>{dimensions}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-muted-foreground">Uploaded At</dt>
            <dd>{datesReady ? formatDateTime(selected.createdAt) : '—'}</dd>
          </div>
          {selected.redacted ? (
            <div className="flex items-start justify-between gap-3">
              <dt className="text-muted-foreground">Redacted</dt>
              <dd>Yes</dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">
          Select an evidence item to view its metadata.
        </p>
      )}
    </article>
  );
}
