'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FindingDetails } from '@/components/findings/finding-details';
import { FindingEvidenceSection } from '@/components/findings/finding-evidence-section';
import { PageNav, scanPageNavItems } from '@/components/layout/page-nav';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { FindingDetailSkeleton } from '@/components/loading/finding-detail-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { findingQuery as findingQueryOptions } from '@/lib/queries';
import { readKnownFindingLayout } from '@/lib/skeleton-cache';
import { displayFindingTitle } from '@/lib/finding-display';

export function FindingReviewPanel({
  findingId,
  scanId,
  open,
  onOpenChange,
}: {
  findingId: string | null;
  scanId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [showEvidence, setShowEvidence] = useState(true);
  const queryClient = useQueryClient();
  const findingQuery = useQuery({
    ...findingQueryOptions(findingId ?? ''),
    enabled: open && Boolean(findingId),
  });
  const finding = findingQuery.data;
  const title = finding ? displayFindingTitle(finding) : 'Problem';
  const pendingLayout = readKnownFindingLayout(queryClient, findingId);

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setShowEvidence(true);
        }
        onOpenChange(nextOpen);
      }}
    >
      <SheetContent
        side="right"
        className="w-full max-w-full gap-0 overflow-x-hidden overflow-y-auto p-0 sm:max-w-3xl data-[side=right]:w-full data-[side=right]:sm:max-w-3xl"
      >
        <div className="border-b border-border px-4 py-3 pr-12">
          <PageNav items={scanPageNavItems({ scanId, findingOpen: true })} />
        </div>
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle className="pr-2">
            {findingQuery.isPending && !finding ? (
              <>
                <span className="sr-only">Loading problem</span>
                <Skeleton className="block h-5 w-3/4 max-w-md" aria-hidden="true" />
              </>
            ) : (
              title
            )}
          </SheetTitle>
          <SheetDescription>
            What happened, how to reproduce it, and the supporting evidence.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 p-4">
          {findingQuery.isPending && !finding ? (
            <FindingDetailSkeleton
              evidenceCount={pendingLayout.evidenceCount}
              hasSuggestedFix={pendingLayout.hasSuggestedFix}
            />
          ) : null}

          {findingQuery.isError && !finding ? (
            <ErrorState
              title="Unable to load problem"
              description={errorMessage(findingQuery.error)}
              action={
                <Button type="button" variant="outline" onClick={() => void findingQuery.refetch()}>
                  Retry
                </Button>
              }
            />
          ) : null}
          {findingQuery.isError && finding ? (
            <ErrorState
              title="Unable to update problem"
              description={errorMessage(findingQuery.error)}
              action={
                <Button type="button" variant="outline" onClick={() => void findingQuery.refetch()}>
                  Retry
                </Button>
              }
            />
          ) : null}

          {finding ? (
            <>
              <FindingDetails finding={finding} />
              <FindingEvidenceSection
                finding={finding}
                showEvidence={showEvidence}
                onToggleEvidence={() => setShowEvidence((value) => !value)}
              />
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
