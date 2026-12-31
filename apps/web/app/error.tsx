'use client';

import { useEffect } from 'react';
import { MainContent } from '@/components/layout/main-content';
import { PageNav } from '@/components/layout/page-nav';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';

export default function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error('Prevue route error', {
      message: error.message,
      digest: error.digest,
      stack: error.stack,
    });
  }, [error]);

  return (
    <MainContent>
      <PageNav
        items={[
          { label: 'Scans', href: '/' },
          { label: 'Error' },
        ]}
      />
      <ErrorState
        title="Unable to load this page"
        description="Prevue could not load this page. Try again."
        action={
          <Button type="button" variant="outline" onClick={() => retry()}>
            Try again
          </Button>
        }
      />
    </MainContent>
  );
}
