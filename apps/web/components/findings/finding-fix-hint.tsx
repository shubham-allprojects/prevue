import type { Finding } from '@/lib/api-types';
import { displayFindingText } from '@/lib/finding-display';

export function FindingFixHint({ finding }: { finding: Finding }) {
  const hint = finding.fixHint;
  if (!hint) {
    if (!finding.suggestedFix) {
      return null;
    }
    return (
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Suggested fix</h3>
        <p className="text-sm text-muted-foreground">
          {displayFindingText(finding.suggestedFix, finding)}
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Likely root cause</h3>
        <p className="text-sm text-muted-foreground">
          {displayFindingText(hint.likelyRootCause, finding)}
        </p>
        <p className="text-xs text-muted-foreground">
          Cause confidence: {confidenceLabel(hint.causeConfidence)}
        </p>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Explanation</h3>
        <p className="text-sm text-muted-foreground">
          {displayFindingText(hint.explanation, finding)}
        </p>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Suggested fix</h3>
        <p className="text-sm text-muted-foreground">
          {displayFindingText(hint.suggestedFix, finding)}
        </p>
      </div>
      {hint.codeExample ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Example pattern</h3>
          <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-3 text-xs">
            {hint.codeExample}
          </pre>
          {hint.codeExampleNote ? (
            <p className="text-xs text-muted-foreground">{hint.codeExampleNote}</p>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Verification</h3>
        <p className="text-sm text-muted-foreground">
          {displayFindingText(hint.verification, finding)}
        </p>
      </div>
    </section>
  );
}

function confidenceLabel(value: string): string {
  if (value === 'confirmed') return 'Confirmed from recorded evidence';
  if (value === 'possible') return 'Possible, not confirmed';
  return 'Uncertain';
}
