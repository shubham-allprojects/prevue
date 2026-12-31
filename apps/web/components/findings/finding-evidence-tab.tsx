'use client';

import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ExpandIcon,
  FileJsonIcon,
  ImageIcon,
  Maximize2Icon,
  RotateCcwIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { apiGetBlob, apiUrl } from '@/lib/api';
import type { FindingEvidence } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { useIsClient } from '@/lib/use-is-client';
import { cn } from '@/lib/utils';

function fileNameFromPath(relativePath: string): string {
  const parts = relativePath.replaceAll('\\', '/').split('/');
  return parts[parts.length - 1] || relativePath;
}

function formatBytes(byteSize: number): string {
  if (!Number.isFinite(byteSize) || byteSize < 0) {
    return '—';
  }
  if (byteSize < 1024) {
    return `${byteSize} B`;
  }
  if (byteSize < 1024 * 1024) {
    return `${(byteSize / 1024).toFixed(byteSize < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
}

function typeLabel(type: string) {
  if (type === 'screenshot') return 'Screenshot';
  if (type === 'console') return 'Console';
  if (type === 'network') return 'Network';
  if (type === 'snapshot') return 'Snapshot';
  if (type === 'api_exchange') return 'API exchange';
  if (type === 'correlation') return 'Correlation';
  return type;
}

function formatContentType(contentType: string): string {
  if (contentType === 'image/png') return 'PNG';
  if (contentType === 'image/jpeg') return 'JPEG';
  if (contentType === 'image/webp') return 'WEBP';
  if (contentType === 'application/json') return 'JSON';
  return contentType;
}

function evidenceFilePath(findingId: string, evidence: FindingEvidence, download = false): string {
  const base = evidence.fileUrl ?? `/findings/${findingId}/evidence/${evidence.id}/file`;
  return download ? `${base}?download=1` : base;
}

type PreviewPayload = { kind: 'text'; text: string } | { kind: 'unsupported' };

export function FindingEvidenceTab({
  findingId,
  evidence,
  notes,
}: {
  findingId: string;
  evidence: FindingEvidence[];
  notes: string[];
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(
    evidence.find((item) => item.contentType.startsWith('image/'))?.id ?? evidence[0]?.id ?? null,
  );
  const [zoom, setZoom] = useState(1);
  const [dimensions, setDimensions] = useState<string>('—');
  const [imageFailed, setImageFailed] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [downloadPending, setDownloadPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const datesReady = useIsClient();

  const resolvedId = evidence.some((item) => item.id === selectedId)
    ? selectedId
    : (evidence[0]?.id ?? null);

  const selectedIndex = useMemo(() => {
    const index = evidence.findIndex((item) => item.id === resolvedId);
    return index >= 0 ? index : 0;
  }, [evidence, resolvedId]);

  const selected = evidence[selectedIndex] ?? null;
  const isImage = selected?.contentType.startsWith('image/') === true;
  const previewQuery = useQuery({
    queryKey: ['evidence-file', findingId, selected?.id],
    enabled: selected !== null && selected.available !== false && !isImage,
    queryFn: async ({ signal }): Promise<PreviewPayload> => {
      if (selected === null) {
        throw new Error('No evidence item is selected.');
      }
      const blob = await apiGetBlob(evidenceFilePath(findingId, selected), { signal });
      if (selected.contentType === 'application/json' || selected.contentType.startsWith('text/')) {
        const text = await blob.text();
        try {
          return { kind: 'text', text: JSON.stringify(JSON.parse(text) as unknown, null, 2) };
        } catch {
          return { kind: 'text', text };
        }
      }
      return { kind: 'unsupported' };
    },
  });

  const previewStatus =
    selected === null
      ? 'idle'
      : selected.available === false || imageFailed
        ? 'missing'
        : isImage
          ? imageLoaded
            ? 'image'
            : 'loading'
          : previewQuery.isPending
            ? 'loading'
            : previewQuery.isError
              ? 'missing'
              : (previewQuery.data?.kind ?? 'loading');
  const missingMessage =
    selected?.available === false
      ? 'The stored evidence file is unavailable.'
      : previewQuery.error instanceof Error
        ? previewQuery.error.message
        : 'The stored evidence file is unavailable.';
  const canPreview = previewStatus === 'image' || previewStatus === 'text';
  const canDownload =
    selected !== null && previewStatus !== 'loading' && previewStatus !== 'missing' && !downloadPending;

  function selectItem(id: string) {
    setSelectedId(id);
    setZoom(1);
    setDimensions('—');
    setImageFailed(false);
    setImageLoaded(false);
    setActionError(null);
    setPreviewAttempt(0);
  }

  function selectIndex(index: number) {
    const item = evidence[index];
    if (item) {
      selectItem(item.id);
    }
  }

  async function downloadSelected() {
    if (selected === null || downloadPending) {
      return;
    }
    setDownloadPending(true);
    setActionError(null);
    try {
      const blob = await apiGetBlob(evidenceFilePath(findingId, selected, true));
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = fileNameFromPath(selected.relativePath);
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'The evidence file could not be downloaded.',
      );
    } finally {
      setDownloadPending(false);
    }
  }

  async function openFullscreen() {
    const node = previewRef.current;
    if (node === null) {
      return;
    }
    setActionError(null);
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await node.requestFullscreen();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Fullscreen preview is unavailable in this browser.',
      );
    }
  }

  if (evidence.length === 0) {
    return (
      <EmptyState
        title="No evidence"
        description="No evidence is attached to this finding."
      />
    );
  }

  return (
    <div className="grid min-w-0 gap-3">
      <article className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-xs">
        <div className="flex gap-3 overflow-x-auto px-4 py-3">
          {evidence.map((item) => {
            const selectedItem = item.id === selected?.id;
            const Icon = item.contentType.startsWith('image/') ? ImageIcon : FileJsonIcon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectItem(item.id)}
                aria-pressed={selectedItem}
                className={cn(
                  'w-40 shrink-0 rounded-lg border p-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  selectedItem ? 'border-foreground bg-muted/40' : 'border-border hover:bg-muted/40',
                )}
              >
                <span className="flex h-20 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Icon className="size-6" aria-hidden="true" />
                </span>
                <span className="mt-2 block truncate text-xs font-medium">{typeLabel(item.type)}</span>
                <span className="block text-xs text-muted-foreground">{formatBytes(item.byteSize)}</span>
              </button>
            );
          })}
        </div>

        <div ref={previewRef} className="relative min-h-[22rem] border-t border-border bg-background">
          <div className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-lg border border-border bg-surface/90 p-1 shadow-xs">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Zoom in"
              disabled={previewStatus !== 'image'}
              onClick={() => setZoom((value) => Math.min(3, Number((value + 0.25).toFixed(2))))}
            >
              <ZoomInIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Zoom out"
              disabled={previewStatus !== 'image'}
              onClick={() => setZoom((value) => Math.max(0.5, Number((value - 0.25).toFixed(2))))}
            >
              <ZoomOutIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Reset zoom"
              disabled={previewStatus !== 'image'}
              onClick={() => setZoom(1)}
            >
              <RotateCcwIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="View fullscreen"
              disabled={!canPreview}
              onClick={() => void openFullscreen()}
            >
              <Maximize2Icon />
            </Button>
          </div>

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
            disabled={selectedIndex >= evidence.length - 1}
            onClick={() => selectIndex(selectedIndex + 1)}
            className="absolute top-1/2 right-3 z-10 -translate-y-1/2"
          >
            <ChevronRightIcon />
          </Button>

          <div className="flex min-h-[22rem] items-center justify-center overflow-auto px-14 py-12">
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
                  'max-h-[28rem] max-w-full origin-center transition-opacity duration-200 motion-reduce:transition-none',
                  imageLoaded ? 'opacity-100' : 'pointer-events-none absolute opacity-0',
                )}
                style={{ transform: `scale(${zoom})` }}
                onLoad={(event) => {
                  const image = event.currentTarget;
                  setImageLoaded(true);
                  setDimensions(`${image.naturalWidth} × ${image.naturalHeight}`);
                }}
                onError={() => {
                  setImageFailed(true);
                  setImageLoaded(false);
                }}
              />
            ) : null}
            {previewStatus === 'text' && previewQuery.data?.kind === 'text' ? (
              <pre className="max-h-[28rem] w-full overflow-auto rounded-lg bg-muted p-3 text-left text-xs">
                {previewQuery.data.text}
              </pre>
            ) : null}
            {previewStatus === 'unsupported' ? (
              <EmptyState
                title="Preview unavailable"
                description="This file type cannot be previewed. Download the original file to inspect it."
                className="max-w-md border-0 bg-transparent px-0 py-0"
              />
            ) : null}
            {previewStatus === 'missing' ? (
              <EmptyState
                title="Evidence file unavailable"
                description={missingMessage}
                className="max-w-md border-0 bg-transparent px-0 py-0"
                action={
                  selected?.available === false ? undefined : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setImageFailed(false);
                        setImageLoaded(false);
                        setPreviewAttempt((value) => value + 1);
                        if (!isImage) {
                          void previewQuery.refetch();
                        }
                      }}
                    >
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
              {selectedIndex + 1} of {evidence.length}
            </p>
          </div>
        </div>
      </article>

      <div className="min-w-0 space-y-3">
        <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
          <h2 className="mb-3 text-sm font-medium">Evidence Details</h2>
          {selected ? (
            <dl className="space-y-3 text-sm">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">File Type</dt>
                <dd className="text-right">
                  {formatContentType(selected.contentType)}
                  <span className="block text-xs text-muted-foreground">{typeLabel(selected.type)}</span>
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
            <p className="text-sm text-muted-foreground">Select an evidence item to view its metadata.</p>
          )}
        </article>

        {notes.length > 0 ? (
          <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
            <h2 className="mb-3 text-sm font-medium">Notes</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {notes.map((note, index) => (
                <li key={`${index}-${note}`}>{note.replace(/Screenshot stored at \S+/gi, 'Screenshot saved.')}</li>
              ))}
            </ul>
          </article>
        ) : null}

        <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
          <h2 className="mb-3 text-sm font-medium">Actions</h2>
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
                onClick={() => void downloadSelected()}
              >
                {downloadPending ? <Spinner /> : null}
                Retry
              </Button>
            </div>
          ) : null}
        </article>
      </div>
    </div>
  );
}
