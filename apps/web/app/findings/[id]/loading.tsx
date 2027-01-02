import { FindingDetailSkeleton } from '@/components/loading/finding-detail-skeleton';
import { MainContent } from '@/components/layout/main-content';
import { PageBackLink } from '@/components/layout/page-nav';

export default function FindingDetailLoading() {
  return (
    <MainContent className="max-w-4xl">
      <PageBackLink href="/" label="Back to Scans" />
      <FindingDetailSkeleton />
    </MainContent>
  );
}
