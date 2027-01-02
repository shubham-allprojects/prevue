'use client';

import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Tooltip({
  content,
  children,
  className,
}: {
  content: string;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <span className={cn('group relative flex h-full w-full', className)}>
      <span className="flex h-full w-full" tabIndex={0} aria-describedby={id}>
        {children}
      </span>
      <span
        id={id}
        role="tooltip"
        className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 z-20 invisible w-64 -translate-x-1/2 rounded-lg border border-border bg-surface px-3 py-2 text-left text-xs text-foreground shadow-md group-hover:visible group-focus-within:visible"
      >
        {content}
      </span>
    </span>
  );
}
