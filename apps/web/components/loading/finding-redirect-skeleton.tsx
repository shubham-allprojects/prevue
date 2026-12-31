import { MainContent } from '@/components/layout/main-content';
import { PageNav } from '@/components/layout/page-nav';
import { FindingDetailSkeleton } from '@/components/loading/finding-detail-skeleton';
import { Skeleton } from '@/components/ui/skeleton';

export function FindingRedirectSkeleton() {
  return (
    <MainContent className="max-w-4xl">
      <p className="sr-only" aria-live="polite">
        Loading problem
      </p>
      <PageNav
        items={[
          { label: 'Scans', href: '/' },
          { label: 'Finding details' },
        ]}
      />
      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <FindingDetailSkeleton />
    </MainContent>
  );
}
