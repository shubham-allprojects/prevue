import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright';

const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

export type AxeNodeResult = {
  html: string;
  target: string[];
  failureSummary: string | null;
};

export type AxeViolationResult = {
  id: string;
  impact: string | null;
  tags: string[];
  help: string;
  helpUrl: string;
  description: string;
  nodes: AxeNodeResult[];
};

export type AxeAuditResult = {
  violations: AxeViolationResult[];
  incomplete: AxeViolationResult[];
};

export async function runAxeAudit(page: Page): Promise<AxeAuditResult> {
  await page.addScriptTag({ content: AXE_SOURCE });
  return page.evaluate(
    async (tags) => {
      const axe = (
        window as unknown as {
          axe: {
            run: (
              context: Document,
              options: { runOnly: { type: string; values: string[] } },
            ) => Promise<{
              violations: Array<{
                id: string;
                impact?: string | null;
                tags: string[];
                help: string;
                helpUrl: string;
                description: string;
                nodes: Array<{ html: string; target: string[]; failureSummary?: string }>;
              }>;
              incomplete: Array<{
                id: string;
                impact?: string | null;
                tags: string[];
                help: string;
                helpUrl: string;
                description: string;
                nodes: Array<{ html: string; target: string[]; failureSummary?: string }>;
              }>;
            }>;
          };
        }
      ).axe;

      const results = await axe.run(document, {
        runOnly: { type: 'tag', values: tags },
      });

      const mapRule = (rule: (typeof results.violations)[number]) => ({
        id: rule.id,
        impact: rule.impact ?? null,
        tags: rule.tags,
        help: rule.help,
        helpUrl: rule.helpUrl,
        description: rule.description,
        nodes: rule.nodes.map((node) => ({
          html: node.html,
          target: node.target,
          failureSummary: node.failureSummary ?? null,
        })),
      });

      return {
        violations: results.violations.map(mapRule),
        incomplete: results.incomplete.map(mapRule),
      };
    },
    [...WCAG_TAGS],
  );
}

export function severityFromImpact(
  impact: string | null,
): 'critical' | 'high' | 'medium' | 'low' | 'informational' {
  switch (impact) {
    case 'critical':
      return 'critical';
    case 'serious':
      return 'high';
    case 'moderate':
      return 'medium';
    case 'minor':
      return 'low';
    default:
      return 'informational';
  }
}
