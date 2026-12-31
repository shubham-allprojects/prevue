'use client';

const SEVERITY_META = [
  { key: 'critical', label: 'Critical', color: 'var(--destructive)' },
  { key: 'high', label: 'High', color: 'var(--warning)' },
  { key: 'medium', label: 'Medium', color: 'var(--info)' },
  { key: 'low', label: 'Low', color: 'var(--success)' },
  { key: 'informational', label: 'Informational', color: 'var(--muted-foreground)' },
] as const;

type FindingsChartProps = {
  counts: Record<string, number>;
  total: number;
};

export function FindingsChart({ counts, total }: FindingsChartProps) {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const segments = SEVERITY_META.reduce<
    Array<(typeof SEVERITY_META)[number] & { length: number; offset: number }>
  >((items, item) => {
    const value = counts[item.key] ?? 0;
    const length = total === 0 ? 0 : (value / total) * circumference;
    const offset = items.reduce((sum, segment) => sum + segment.length, 0);
    items.push({ ...item, length, offset });
    return items;
  }, []);

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative size-40 shrink-0">
        <svg viewBox="0 0 140 140" className="size-40 -rotate-90" aria-hidden="true">
          <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--muted)" strokeWidth="14" />
          {segments.map((item) => (
            <circle
              key={item.key}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={item.color}
              strokeWidth="14"
              strokeDasharray={`${item.length} ${circumference - item.length}`}
              strokeDashoffset={-item.offset}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-2xl font-semibold">{total}</p>
          <p className="text-xs text-muted-foreground">Total Findings</p>
        </div>
      </div>
      <ul className="w-full space-y-2 text-sm">
        {SEVERITY_META.map((item) => (
          <li key={item.key} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span
                className="size-2.5 rounded-sm"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              {item.label}
            </span>
            <span className="font-medium">{counts[item.key] ?? 0}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
