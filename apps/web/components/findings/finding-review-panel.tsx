'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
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
import { Skeleton } from '@/components/ui/skeleton';
import { apiGet } from '@/lib/api';
import type { Finding } from '@/lib/api-types';
import { displayFindingText, displayFindingTitle } from '@/lib/finding-display';

const FindingEvidenceTab = dynamic(
  () => import('@/components/findings/finding-evidence-tab').then((module) => module.FindingEvidenceTab),
  {
    loading: () => <Skeleton className="h-64 w-full rounded-xl" />,
  },
);

function severityLabel(severity: string) {
  return severity.charAt(0).toUpperCase() + severity.slice(1);
}

function severityVariant(severity: string) {
  if (severity === 'critical' || severity === 'high') return 'destructive' as const;
  if (severity === 'medium') return 'warning' as const;
  if (severity === 'low') return 'info' as const;
  return 'secondary' as const;
}

export function FindingReviewPanel({
  findingId,
  open,
  onOpenChange,
}: {
  findingId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [showEvidence, setShowEvidence] = useState(true);
  const findingQuery = useQuery({
    queryKey: ['finding', findingId],
    queryFn: () => apiGet<Finding>(`/findings/${findingId}`),
    enabled: open && Boolean(findingId),
  });
  const finding = findingQuery.data;
  const title = finding ? displayFindingTitle(finding) : 'Problem';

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
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle className="pr-2">{title}</SheetTitle>
          <SheetDescription>
            What happened, how to reproduce it, and the supporting evidence.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 p-4">
          {findingQuery.isPending ? (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-32 w-full rounded-xl" />
              <Skeleton className="h-48 w-full rounded-xl" />
            </div>
          ) : null}

          {findingQuery.isError ? (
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

          {finding ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={severityVariant(finding.severity)}>
                  {severityLabel(finding.severity)}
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
