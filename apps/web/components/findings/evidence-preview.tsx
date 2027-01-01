import type { RefObject } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { EvidenceZoomControls } from '@/components/findings/evidence-zoom-controls';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { apiUrl } from '@/lib/api';
import { evidenceFilePath, formatBytes, typeLabel } from '@/lib/evidence-display';
import type { EvidencePreviewState } from '@/lib/use-evidence-preview';
import { evidenceZoomClass } from '@/lib/evidence-zoom';
import { cn } from '@/lib/utils';

export function EvidencePreview({
  findingId,
  evidenceCount,
  previewRef,
  preview,
}: {
  findingId: string;
  evidenceCount: number;
  previewRef: RefObject<HTMLDivElement | null>;
  preview: EvidencePreviewState;
}) {
  const {
    selected,
    selectedIndex,
    isImage,
    previewStatus,
    previewText,
    missingMessage,
    zoom,
    imageLoaded,
    previewAttempt,
    selectIndex,
    handleImageLoad,
    handleImageError,
    retryPreview,
  } = preview;

  return (
    <div ref={previewRef} className="relative min-h-88 border-t border-border bg-background">
      <EvidenceZoomControls preview={preview} />

      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="Previous evidence"
        disabled={selectedIndex <= 0}
        onClick={() => selectIndex(selectedIndex - 1)}
        className="absolute top-1/2 left-3 z-10 -translate-y-1/2"
      >
        <ChevronLeftIcon />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="Next evidence"
        disabled={selectedIndex >= evidenceCount - 1}
        onClick={() => selectIndex(selectedIndex + 1)}
        className="absolute top-1/2 right-3 z-10 -translate-y-1/2"
      >
        <ChevronRightIcon />
      </Button>

      <div className="flex min-h-88 items-center justify-center overflow-auto px-14 py-12">
        {previewStatus === 'loading' ? (
          <div className="flex w-full max-w-md flex-col items-center gap-3" aria-busy="true">
            <p className="sr-only">Loading evidence preview</p>
            <Skeleton className="h-48 w-full rounded-lg" aria-hidden="true" />
          </div>
        ) : null}
        {isImage && selected && previewStatus !== 'missing' ? (
          // Evidence files are served by the local API, not the Next image optimizer.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${selected.id}-${previewAttempt}`}
            src={apiUrl(evidenceFilePath(findingId, selected))}
            alt="Screenshot of the affected page"
            loading="lazy"
            decoding="async"
            className={cn(
              'max-h-112 max-w-full origin-center transition-opacity duration-200 motion-reduce:transition-none',
              evidenceZoomClass(zoom),
              imageLoaded ? 'opacity-100' : 'pointer-events-none absolute opacity-0',
            )}
            onLoad={(event) => handleImageLoad(event.currentTarget)}
            onError={handleImageError}
          />
        ) : null}
        {previewStatus === 'text' && previewText !== null ? (
          <pre className="max-h-112 w-full overflow-auto rounded-lg bg-muted p-3 text-left text-xs">
            {previewText}
          </pre>
        ) : null}
        {previewStatus === 'unsupported' ? (
          <EmptyState
            heading="h4"
            title="Preview unavailable"
            description="This file type cannot be previewed. Download the original file to inspect it."
            className="max-w-md border-0 bg-transparent px-0 py-0"
          />
        ) : null}
        {previewStatus === 'missing' ? (
          <EmptyState
            heading="h4"
            title="Evidence file unavailable"
            description={missingMessage}
            className="max-w-md border-0 bg-transparent px-0 py-0"
            action={
              selected?.available === false ? undefined : (
                <Button type="button" variant="outline" size="sm" onClick={retryPreview}>
                  Retry
                </Button>
              )
            }
          />
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground">
        <p className="truncate">
          {selected ? `${typeLabel(selected.type)} (${formatBytes(selected.byteSize)})` : '—'}
        </p>
        <p className="shrink-0 whitespace-nowrap">
          {selectedIndex + 1} of {evidenceCount}
        </p>
      </div>
    </div>
  );
}
