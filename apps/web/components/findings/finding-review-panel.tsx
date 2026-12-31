'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PageNav, scanPageNavItems } from '@/components/layout/page-nav';
import { Badge } from '@/components/ui/badge';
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
import { FindingEvidenceSkeleton } from '@/components/loading/finding-evidence-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { apiGet } from '@/lib/api';
import { findingQueryKey, SETTLED_QUERY_STALE_MS } from '@/lib/query-keys';
import { readKnownFindingLayout } from '@/lib/skeleton-cache';
import type { Finding } from '@/lib/api-types';
import {
  displayFindingText,
  displayFindingTitle,
  findingSeverityLabel,
  findingSeverityVariant,
} from '@/lib/finding-display';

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
  () => import('@/components/findings/finding-evidence-tab').then((module) => module.FindingEvidenceTab),
  {
    loading: () => <FindingEvidenceTabSkeleton />,
  },
);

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
    queryKey: findingQueryKey(findingId ?? ''),
    queryFn: ({ signal }) => apiGet<Finding>(`/findings/${findingId}`, { signal }),
    enabled: open && Boolean(findingId),
    staleTime: SETTLED_QUERY_STALE_MS,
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
              description={
                findingQuery.error instanceof Error
                  ? findingQuery.error.message
                  : 'The API request failed.'
              }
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
              description={
                findingQuery.error instanceof Error
                  ? findingQuery.error.message
                  : 'The API request failed.'
              }
              action={
                <Button type="button" variant="outline" onClick={() => void findingQuery.refetch()}>
                  Retry
                </Button>
              }
            />
          ) : null}

          {finding ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={findingSeverityVariant(finding.severity)}>
                  {findingSeverityLabel(finding.severity)}
                </Badge>
                <Badge variant="outline">
                  {finding.source === 'ai' || finding.module === 'ai'
                    ? 'AI Discovered'
                    : 'Standard Detection'}
                </Badge>
              </div>

              {finding.affectedUrl ? (
                <p className="text-sm text-muted-foreground">
                  Affected URL:{' '}
                  <a
                    href={finding.affectedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-foreground hover:underline"
                  >
                    {finding.affectedUrl}
                  </a>
                </p>
              ) : null}

              <section className="space-y-2">
                <h3 className="text-sm font-medium">What happened</h3>
                <p className="text-sm text-muted-foreground">
                  {displayFindingText(finding.description, finding) || title}
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-medium">Steps to reproduce</h3>
                {(finding.reproductionSteps ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No reproduction steps were recorded for this problem.
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {(finding.reproductionSteps ?? []).map((step, index) => (
                      <li key={`${index}-${step}`} className="flex gap-2 text-sm">
                        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
                          {index + 1}
                        </span>
                        <span>{displayFindingText(step, finding) || step}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section className="grid gap-3 sm:grid-cols-2">
                <article className="rounded-xl border border-border p-3">
                  <h3 className="text-sm font-medium">Expected behaviour</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {displayFindingText(finding.expectedBehavior, finding) ||
                      'Expected behaviour was not recorded.'}
                  </p>
                </article>
                <article className="rounded-xl border border-border p-3">
                  <h3 className="text-sm font-medium">Actual behaviour</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {displayFindingText(finding.actualBehavior, finding) ||
                      'Actual behaviour was not recorded.'}
                  </p>
                </article>
              </section>

              {finding.suggestedFix ? (
                <section className="space-y-2">
                  <h3 className="text-sm font-medium">Suggested fix</h3>
                  <p className="text-sm text-muted-foreground">
                    {displayFindingText(finding.suggestedFix, finding)}
                  </p>
                </section>
              ) : null}

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium">
                    Evidence ({finding.evidence?.length ?? 0})
                  </h3>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowEvidence((value) => !value)}
                  >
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
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
