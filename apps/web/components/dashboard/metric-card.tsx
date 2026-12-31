import type { LucideIcon } from 'lucide-react';
import { cn } from 'cn';

type MetricCardProps = {
  label: string;
  value: string;
  hint: string;
  icon: LucideIcon;
  tone?: 'default' | 'danger' | 'success' | 'info' | 'warning';
};

const TONE_CLASS = {
  default: 'bg-muted text-foreground',
  danger: 'bg-destructive/10 text-destructive',
  success: 'bg-success/10 text-success',
  info: 'bg-info/10 text-info',
  warning: 'bg-warning/15 text-warning-foreground',
} as const;

export function MetricCard({ label, value, hint, icon: Icon, tone = 'default' }: MetricCardProps) {
  return (
    <article className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-xs">
      <div className="flex items-start gap-3">
        <span
          className={cn('flex size-9 items-center justify-center rounded-lg', TONE_CLASS[tone])}
        >
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
    </article>
  );
}
