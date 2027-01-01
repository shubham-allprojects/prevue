import { Maximize2Icon, RotateCcwIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EvidencePreviewState } from '@/lib/use-evidence-preview';

export function EvidenceZoomControls({ preview }: { preview: EvidencePreviewState }) {
  const { previewStatus, canPreview, setZoom, openFullscreen } = preview;

  return (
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
  );
}
