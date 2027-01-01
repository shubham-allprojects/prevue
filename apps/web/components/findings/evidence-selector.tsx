import { FileJsonIcon, ImageIcon } from 'lucide-react';
import type { FindingEvidence } from '@/lib/api-types';
import { formatBytes, typeLabel } from '@/lib/evidence-display';
import { cn } from '@/lib/utils';

export function EvidenceSelector({
  evidence,
  selectedId,
  onSelect,
}: {
  evidence: FindingEvidence[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex gap-3 overflow-x-auto px-4 py-3">
      {evidence.map((item) => {
        const selectedItem = item.id === selectedId;
        const Icon = item.contentType.startsWith('image/') ? ImageIcon : FileJsonIcon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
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
            <span className="block text-xs text-muted-foreground">
              {formatBytes(item.byteSize)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
