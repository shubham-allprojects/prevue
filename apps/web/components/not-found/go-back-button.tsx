'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';

export function GoBackButton({ className }: { className?: string }) {
  const router = useRouter();

  return (
    <button
      type="button"
      className={cn(className)}
      onClick={() => {
        if (window.history.length > 1) {
          router.back();
          return;
        }

        router.push('/');
      }}
    >
      <ArrowLeft aria-hidden="true" />
      Go Back
    </button>
  );
}
