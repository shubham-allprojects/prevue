import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFindingFixHint } from './finding-fix-hints.js';

describe('finding fix hints', () => {
  it('uses recorded evidence and does not invent file paths or line numbers', () => {
    const hint = buildFindingFixHint({
      fingerprint: 'console.error:http://localhost:3100/scans/one',
      classification: 'confirmed_defect',
      module: 'browser',
      title: 'console.error failed for http://localhost:3100/scans/one.',
      actualBehavior: 'Applying inline style violates the Content Security Policy directive.',
      probableRootCause: 'Recorded console error about an inline style.',
      suggestedFix: 'Suggestion: fix the recorded console error.',
      affectedUrl: 'http://localhost:3100/scans/one',
    });

    expect(hint.causeConfidence).toBe('confirmed');
    expect(hint.likelyRootCause).toContain('Recorded console error');
    expect(hint.suggestedFix).toContain('inline style');
    expect(hint.suggestedFix).toMatch(/CSP|Content Security Policy/i);
    expect(hint.verification).toContain('http://localhost:3100/scans/one');
    expect(hint.explanation.match(/Recorded fact:/g)?.length ?? 0).toBeLessThan(2);

    const described = buildFindingFixHint({
      fingerprint: 'flow.persistence_failed:http://localhost:3100/scans/one',
      classification: 'confirmed_defect',
      module: 'cross_layer',
      title: 'A persistence request failed.',
      description:
        'A persistence request failed. Recorded fact: Screenshot stored at scan/page.png.',
      actualBehavior: 'POST /backend/scans returned HTTP 409.',
    });
    expect(described.explanation.match(/Recorded fact:/g)?.length ?? 0).toBe(1);
    expect(described.explanation).toContain('HTTP 409');
    expect(described.explanation).not.toMatch(/Screenshot stored/i);
    expect(described.suggestedFix).toContain('HTTP 409');
    expect(JSON.stringify(hint)).not.toMatch(/line \d+/i);
    expect(JSON.stringify(hint)).not.toMatch(/src\/.+\.tsx?/);
  });

  it('labels possible causes when the finding is only a potential issue', () => {
    const hint = buildFindingFixHint({
      fingerprint: 'a11y.color-contrast:http://localhost:3100/#main',
      classification: 'potential_issue',
      module: 'accessibility',
      title: 'Accessibility contrast needs review.',
      actualBehavior: 'Contrast could not be confirmed from the recorded snapshot.',
    });
    expect(hint.causeConfidence).toBe('possible');
    expect(hint.likelyRootCause).toMatch(/Possible cause/);
  });

  it('keeps a stored AI fix when the finding came from AI Advanced Scan', () => {
    const hint = buildFindingFixHint({
      fingerprint: 'ai.workflow:http://localhost:3100/checkout',
      classification: 'potential_issue',
      module: 'ai',
      title: 'Checkout did not confirm the order.',
      actualBehavior: 'The confirmation message was missing after submit.',
      suggestedFix: 'Suggestion: show the recorded confirmation after a successful submit.',
      affectedUrl: 'http://localhost:3100/checkout',
    });
    expect(hint.source).toBe('ai');
    expect(hint.suggestedFix).toContain('recorded confirmation');
    expect(hint.causeConfidence).toBe('possible');
  });

  it('does not call OpenAI from standard finding hint generation', () => {
    const source = readFileSync(resolve('src/findings/finding-fix-hints.ts'), 'utf8');
    const findings = readFileSync(resolve('src/findings/findings.service.ts'), 'utf8');
    expect(source).not.toMatch(/openai/i);
    expect(findings).not.toMatch(/openai/i);
  });
});
