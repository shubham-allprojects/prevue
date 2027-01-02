import { Badge } from '@/components/ui/badge';
import type { ScanSummary } from '@/lib/api-types';

const LABELS: Record<string, string> = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: 'WebKit',
};

export function ScanBrowsers({ scan }: { scan: ScanSummary }) {
  const browsers = scan.browsers;
  if (
    !browsers ||
    !Array.isArray(browsers.detected) ||
    browsers.detected.length === 0
  ) {
    return null;
  }

  return (
    <section
      className="rounded-xl border border-border bg-surface p-4"
      aria-labelledby="scan-browsers"
    >
      <h2 id="scan-browsers" className="text-sm font-medium">
        Browsers
      </h2>
      <ul className="mt-3 space-y-2">
        {browsers.detected.map((browser) => {
          const unavailable = browsers.unavailable.find((item) => item.browser === browser);
          const failed = browsers.failed.find((item) => item.browser === browser);
          const executed = browsers.executed.includes(browser);
          const current =
            browsers.current === browser && (scan.status === 'running' || scan.status === 'paused');
          const status = unavailable
            ? 'Unavailable'
            : failed
              ? 'Failed'
              : executed
                ? 'Scanned'
                : current
                  ? 'Scanning'
                  : browsers.available.includes(browser)
                    ? 'Pending'
                    : 'Not scanned';
          const reason = unavailable?.reason ?? failed?.reason ?? null;
          return (
            <li key={browser} className="text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{LABELS[browser] ?? browser}</span>
                <Badge variant={badgeVariant(status)}>{status}</Badge>
              </div>
              {unavailable ? (
                <p className="mt-1 text-muted-foreground">
                  This browser is unavailable in this environment and was not scanned. {reason}
                </p>
              ) : reason ? (
                <p className="mt-1 text-muted-foreground">{reason}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function badgeVariant(status: string) {
  if (status === 'Scanned') return 'success' as const;
  if (status === 'Scanning') return 'info' as const;
  if (status === 'Failed') return 'destructive' as const;
  if (status === 'Unavailable') return 'secondary' as const;
  return 'outline' as const;
}
