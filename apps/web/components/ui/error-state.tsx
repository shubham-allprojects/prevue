import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type ErrorStateProps = {
  title?: string;
  description: string;
  action?: ReactNode;
  className?: string;
};

export function ErrorState({
  title = 'Something went wrong',
  description,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6',
        className,
      )}
    >
      <h2 className="text-sm font-medium text-destructive">{title}</h2>
      <p className="max-w-prose text-sm text-muted-foreground">{description}</p>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}
