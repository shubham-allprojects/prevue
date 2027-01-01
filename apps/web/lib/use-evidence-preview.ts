import { useMemo, useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiDownload, apiGetBlob, errorMessage } from '@/lib/api';
import type { FindingEvidence } from '@/lib/api-types';
import { evidenceFilePath, fileNameFromPath } from '@/lib/evidence-display';

type PreviewPayload = { kind: 'text'; text: string } | { kind: 'unsupported' };
type EvidenceAction = 'download' | 'fullscreen';

export type EvidencePreviewState = ReturnType<typeof useEvidencePreview>;

export function useEvidencePreview({
  findingId,
  evidence,
  previewRef,
}: {
  findingId: string;
  evidence: FindingEvidence[];
  previewRef: RefObject<HTMLDivElement | null>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    evidence.find((item) => item.contentType.startsWith('image/'))?.id ?? evidence[0]?.id ?? null,
  );
  const [zoom, setZoom] = useState(1);
  const [dimensions, setDimensions] = useState<string>('—');
  const [imageFailed, setImageFailed] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [downloadPending, setDownloadPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<EvidenceAction | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);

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

  let previewStatus: 'idle' | 'loading' | 'missing' | 'image' | PreviewPayload['kind'];
  if (selected === null) {
    previewStatus = 'idle';
  } else if (selected.available === false || imageFailed) {
    previewStatus = 'missing';
  } else if (isImage) {
    previewStatus = imageLoaded ? 'image' : 'loading';
  } else if (previewQuery.isPending) {
    previewStatus = 'loading';
  } else if (previewQuery.isError) {
    previewStatus = 'missing';
  } else {
    previewStatus = previewQuery.data?.kind ?? 'loading';
  }
  const missingMessage = errorMessage(
    selected?.available === false ? null : previewQuery.error,
    'The stored evidence file is unavailable.',
  );
  const canPreview = previewStatus === 'image' || previewStatus === 'text';
  const canDownload =
    selected !== null &&
    previewStatus !== 'loading' &&
    previewStatus !== 'missing' &&
    !downloadPending;

  function selectItem(id: string) {
    setSelectedId(id);
    setZoom(1);
    setDimensions('—');
    setImageFailed(false);
    setImageLoaded(false);
    setActionError(null);
    setLastFailedAction(null);
    setPreviewAttempt(0);
  }

  function selectIndex(index: number) {
    const item = evidence[index];
    if (item) {
      selectItem(item.id);
    }
  }

  function handleImageLoad(image: HTMLImageElement) {
    setImageLoaded(true);
    setDimensions(`${image.naturalWidth} × ${image.naturalHeight}`);
  }

  function handleImageError() {
    setImageFailed(true);
    setImageLoaded(false);
  }

  function retryPreview() {
    setImageFailed(false);
    setImageLoaded(false);
    setPreviewAttempt((value) => value + 1);
    if (!isImage) {
      void previewQuery.refetch();
    }
  }

  async function downloadSelected() {
    if (selected === null || downloadPending) {
      return;
    }
    setDownloadPending(true);
    setActionError(null);
    setLastFailedAction(null);
    try {
      await apiDownload(
        evidenceFilePath(findingId, selected, true),
        fileNameFromPath(selected.relativePath),
      );
    } catch (error) {
      setActionError(errorMessage(error, 'The evidence file could not be downloaded.'));
      setLastFailedAction('download');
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
    setLastFailedAction(null);
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await node.requestFullscreen();
    } catch (error) {
      setActionError(errorMessage(error, 'Fullscreen preview is unavailable in this browser.'));
      setLastFailedAction('fullscreen');
    }
  }

  async function retryLastAction() {
    if (lastFailedAction === 'fullscreen') {
      await openFullscreen();
      return;
    }
    await downloadSelected();
  }

  return {
    selected,
    selectedIndex,
    isImage,
    previewStatus,
    previewText: previewQuery.data?.kind === 'text' ? previewQuery.data.text : null,
    missingMessage,
    canPreview,
    canDownload,
    zoom,
    setZoom,
    dimensions,
    imageLoaded,
    previewAttempt,
    downloadPending,
    actionError,
    lastFailedAction,
    selectItem,
    selectIndex,
    handleImageLoad,
    handleImageError,
    retryPreview,
    downloadSelected,
    openFullscreen,
    retryLastAction,
  };
}
