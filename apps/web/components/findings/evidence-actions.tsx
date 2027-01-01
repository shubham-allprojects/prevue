import { DownloadIcon, ExpandIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import type { EvidencePreviewState } from '@/lib/use-evidence-preview';

export function EvidenceActions({ preview }: { preview: EvidencePreviewState }) {
  const {
    previewStatus,
    canPreview,
    canDownload,
    downloadPending,
    actionError,
    downloadSelected,
    openFullscreen,
    retryLastAction,
  } = preview;

  return (
    <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
      <h4 className="mb-3 text-sm font-medium">Actions</h4>
      <div className="space-y-2">
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start"
          disabled={!canPreview}
          onClick={() => void openFullscreen()}
        >
          <ExpandIcon />
          View Fullscreen
        </Button>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start"
          disabled={!canDownload}
          onClick={() => void downloadSelected()}
        >
          {downloadPending ? <Spinner /> : <DownloadIcon />}
          {downloadPending ? 'Downloading…' : 'Download'}
        </Button>
      </div>
      {previewStatus === 'missing' ? (
        <p className="mt-3 text-xs text-muted-foreground">
          The original file could not be retrieved from storage.
        </p>
      ) : null}
      {actionError ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-destructive" role="alert">
            {actionError}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={downloadPending}
            onClick={() => void retryLastAction()}
          >
            {downloadPending ? <Spinner /> : null}
            Retry
          </Button>
        </div>
      ) : null}
    </article>
  );
}
