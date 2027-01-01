'use client';

import { useRef } from 'react';
import { EvidenceActions } from '@/components/findings/evidence-actions';
import { EvidenceDetails } from '@/components/findings/evidence-details';
import { EvidencePreview } from '@/components/findings/evidence-preview';
import { EvidenceSelector } from '@/components/findings/evidence-selector';
import { EmptyState } from '@/components/ui/empty-state';
import type { FindingEvidence } from '@/lib/api-types';
import { useEvidencePreview } from '@/lib/use-evidence-preview';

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
  const preview = useEvidencePreview({ findingId, evidence, previewRef });

  if (evidence.length === 0) {
    return (
      <EmptyState
        heading="h4"
        title="No evidence"
        description="No evidence is attached to this finding."
      />
    );
  }

  return (
    <div className="grid min-w-0 gap-3">
      <article className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-xs">
        <EvidenceSelector
          evidence={evidence}
          selectedId={preview.selected?.id}
          onSelect={preview.selectItem}
        />

        <EvidencePreview
          findingId={findingId}
          evidenceCount={evidence.length}
          previewRef={previewRef}
          preview={preview}
        />
      </article>

      <div className="min-w-0 space-y-3">
        <EvidenceDetails selected={preview.selected} dimensions={preview.dimensions} />

        {notes.length > 0 ? (
          <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
            <h4 className="mb-3 text-sm font-medium">Notes</h4>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {notes.map((note, index) => (
                <li key={`${index}-${note}`}>
                  {note.replace(/Screenshot stored at \S+/gi, 'Screenshot saved.')}
                </li>
              ))}
            </ul>
          </article>
        ) : null}

        <EvidenceActions preview={preview} />
      </div>
    </div>
  );
}
