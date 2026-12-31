import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

type LoadingIndicatorProps = {
  label?: string;
  className?: string;
};

export function LoadingIndicator({ label = 'Loading', className }: LoadingIndicatorProps) {
  return (
    <div className={cn('inline-flex items-center gap-2 text-sm text-muted-foreground', className)}>
      <Spinner aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
