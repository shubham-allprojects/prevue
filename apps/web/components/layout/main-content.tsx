import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type MainContentProps = {
  children: ReactNode;
  className?: string;
};

export function MainContent({ children, className }: MainContentProps) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full min-w-0 max-w-[var(--content-max-width)] flex-1 flex-col gap-6 px-[var(--page-padding)] py-5',
        className,
      )}
    >
      {children}
    </div>
  );
}
