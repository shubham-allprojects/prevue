'use client';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { FindingEvidenceSkeleton } from '@/components/loading/finding-evidence-skeleton';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { Finding } from '@/lib/api-types';
import { readKnownFindingLayout } from '@/lib/skeleton-cache';

function FindingEvidenceTabSkeleton() {
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const findingId =
    searchParams.get('finding') ?? pathname.match(/^\/findings\/([^/]+)$/)?.[1] ?? null;
  const layout = readKnownFindingLayout(queryClient, findingId);
  if (layout.evidenceCount === 0) {
    return <Skeleton className="h-24 w-full rounded-lg" aria-hidden="true" />;
  }
  return <FindingEvidenceSkeleton itemCount={layout.evidenceCount} />;
}

const FindingEvidenceTab = dynamic(
  () =>
    import('@/components/findings/finding-evidence-tab').then(
      (module) => module.FindingEvidenceTab,
    ),
  {
    loading: () => <FindingEvidenceTabSkeleton />,
  },
);

export function FindingEvidenceSection({
  finding,
  showEvidence,
  onToggleEvidence,
}: {
  finding: Finding;
  showEvidence: boolean;
  onToggleEvidence: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">Evidence ({finding.evidence?.length ?? 0})</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onToggleEvidence}>
          {showEvidence ? 'Hide evidence' : 'Show evidence'}
        </Button>
      </div>
      {showEvidence ? (
        <FindingEvidenceTab
          findingId={finding.id}
          evidence={finding.evidence ?? []}
          notes={finding.evidenceNotes ?? []}
        />
      ) : null}
    </section>
  );
}
