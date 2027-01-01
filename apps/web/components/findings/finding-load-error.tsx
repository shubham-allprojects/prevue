'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { MainContent } from '@/components/layout/main-content';
import { PageBackLink } from '@/components/layout/page-nav';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';

export function FindingLoadError({ message }: { message: string }) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();

  return (
    <MainContent className="max-w-4xl">
      <PageBackLink href="/" label="Back to Scans" />
      <ErrorState
        title="Unable to load problem"
        description={message}
        action={
          <Button
            type="button"
            variant="outline"
            disabled={retrying}
            onClick={() => startRetry(() => router.refresh())}
          >
            Retry
          </Button>
        }
      />
    </MainContent>
  );
}
