import { Injectable } from '@nestjs/common';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { slugify } from './ai-scan.dedupe.js';
import type { SuggestedScenario } from './ai-scan.scenarios.js';
import type { WebsiteUnderstanding } from './ai-scan.understand.js';

@Injectable()
export class AiInsightStore {
  constructor(private readonly prisma: PrismaService) {}

  async saveUnderstanding(scanId: string, understanding: WebsiteUnderstanding): Promise<void> {
    await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'snapshot',
      fileName: 'ai-understanding.json',
      contents: Buffer.from(JSON.stringify(understanding), 'utf8'),
      contentType: 'application/json',
    });
  }

  async saveScenarios(
    scanId: string,
    url: string,
    scenarios: SuggestedScenario[],
  ): Promise<number> {
    let stored = 0;
    for (const scenario of scenarios) {
      const fingerprint = `ai.scenario:${url}#${slugify(scenario.title)}`;
      try {
        await this.prisma.finding.create({
          data: {
            scanId,
            fingerprint,
            classification: 'untested_area',
            module: 'ai',
            severity: 'informational',
            title: scenario.title,
            status: 'open',
            rootCause: 'This is a suggested scenario, not a confirmed bug.',
            assumptions: JSON.stringify([
              'expected: Developers can use this scenario for further investigation.',
              'actual: The scenario was suggested from observed pages and was not executed as a confirmed defect.',
              'classification: suggested scenario',
            ]),
            reproductionSteps: JSON.stringify(scenario.steps),
            evidenceNotes: JSON.stringify([scenario.steps.join(' ')]),
          },
        });
        stored += 1;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
      }
    }
    return stored;
  }
}
