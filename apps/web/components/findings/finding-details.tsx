import { Badge } from '@/components/ui/badge';
import type { Finding } from '@/lib/api-types';
import {
  displayFindingText,
  displayFindingTitle,
  findingSeverityLabel,
  findingSeverityVariant,
} from '@/lib/finding-display';
import { safeHttpUrl } from '@/lib/scan-url';

export function FindingDetails({ finding }: { finding: Finding }) {
  const affectedHref = safeHttpUrl(finding.affectedUrl);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={findingSeverityVariant(finding.severity)}>
          {findingSeverityLabel(finding.severity)}
        </Badge>
        <Badge variant="outline">
          {finding.source === 'ai' || finding.module === 'ai'
            ? 'AI Discovered'
            : 'Standard Detection'}
        </Badge>
      </div>

      {finding.affectedUrl ? (
        <p className="text-sm text-muted-foreground">
          Affected URL:{' '}
          {affectedHref ? (
            <a
              href={affectedHref}
              tabIndex={0}
              target="_blank"
              rel="noreferrer"
              className="break-all text-foreground hover:underline"
            >
              {finding.affectedUrl}
            </a>
          ) : (
            <span className="break-all text-foreground">{finding.affectedUrl}</span>
          )}
        </p>
      ) : null}

      <section className="space-y-2">
        <h3 className="text-sm font-medium">What happened</h3>
        <p className="text-sm text-muted-foreground">
          {displayFindingText(finding.description, finding) || displayFindingTitle(finding)}
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Steps to reproduce</h3>
        {(finding.reproductionSteps ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No reproduction steps were recorded for this problem.
          </p>
        ) : (
          <ol className="space-y-2">
            {(finding.reproductionSteps ?? []).map((step, index) => (
              <li key={`${index}-${step}`} className="flex gap-2 text-sm">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
                  {index + 1}
                </span>
                <span>{displayFindingText(step, finding) || step}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-border p-3">
          <h3 className="text-sm font-medium">Expected behaviour</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {displayFindingText(finding.expectedBehavior, finding) ||
              'Expected behaviour was not recorded.'}
          </p>
        </article>
        <article className="rounded-xl border border-border p-3">
          <h3 className="text-sm font-medium">Actual behaviour</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {displayFindingText(finding.actualBehavior, finding) ||
              'Actual behaviour was not recorded.'}
          </p>
        </article>
      </section>

      {finding.suggestedFix ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Suggested fix</h3>
          <p className="text-sm text-muted-foreground">
            {displayFindingText(finding.suggestedFix, finding)}
          </p>
        </section>
      ) : null}
    </>
  );
}
