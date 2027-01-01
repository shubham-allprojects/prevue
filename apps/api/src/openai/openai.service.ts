import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import OpenAI from 'openai';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import { FindingsService, type FindingResponse } from '../findings/findings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { redactAndTruncate, redactValue } from '../security/redact.js';
import type { FindingAnalysisResponse, ScanAnalysisResponse } from './openai.types.js';

const MAX_EVIDENCE_ITEMS = 6;
const MAX_EVIDENCE_CHARS = 1200;
const MAX_SCAN_FINDINGS = 20;

@Injectable()
export class OpenAiAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly findingsService: FindingsService,
  ) {}

  isConfigured(): boolean {
    return false;
  }

  async getFindingAnalysis(findingId: string): Promise<FindingAnalysisResponse> {
    const stored = await this.prisma.findingAnalysis.findUnique({ where: { findingId } });
    if (stored === null) {
      throw new NotFoundException(`OpenAI analysis for finding ${findingId} was not found.`);
    }
    return this.toResponse(stored);
  }

  async analyzeFinding(findingId: string, force = false): Promise<FindingAnalysisResponse> {
    const finding = await this.findingsService.findOne(findingId);
    const inputHash = this.inputHash(finding);
    const existing = await this.prisma.findingAnalysis.findUnique({ where: { findingId } });
    if (!force && existing !== null && existing.inputHash === inputHash) {
      return this.toResponse(existing);
    }

    const analysis = await this.requestAnalysis(finding);
    const stored = await this.prisma.findingAnalysis.upsert({
      where: { findingId },
      update: {
        model: analysis.model,
        inputHash,
        explanation: analysis.explanation,
        probableCause: analysis.probableCause,
        suggestedFix: analysis.suggestedFix,
        improvements: JSON.stringify(analysis.improvements),
      },
      create: {
        findingId,
        model: analysis.model,
        inputHash,
        explanation: analysis.explanation,
        probableCause: analysis.probableCause,
        suggestedFix: analysis.suggestedFix,
        improvements: JSON.stringify(analysis.improvements),
      },
    });
    return this.toResponse(stored);
  }

  async analyzeScan(scanId: string, force = false): Promise<ScanAnalysisResponse> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }
    if (scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused') {
      throw new BadRequestException('OpenAI analysis is available after the scan finishes.');
    }

    const findings = (await this.findingsService.findAll({ scanId })).slice(0, MAX_SCAN_FINDINGS);
    const results: FindingAnalysisResponse[] = [];
    let reused = 0;
    let failed = 0;

    for (const finding of findings) {
      try {
        const before = await this.prisma.findingAnalysis.findUnique({ where: { findingId: finding.id } });
        const result = await this.analyzeFinding(finding.id, force);
        if (!force && before !== null && before.inputHash === this.inputHash(finding)) {
          reused += 1;
        }
        results.push(result);
      } catch (error) {
        if (error instanceof ServiceUnavailableException || error instanceof BadRequestException) {
          throw error;
        }
        failed += 1;
      }
    }

    return {
      scanId,
      analyzed: results.length,
      reused,
      failed,
      results,
    };
  }

  async analysesForScan(scanId: string): Promise<Map<string, FindingAnalysisResponse>> {
    const rows = await this.prisma.findingAnalysis.findMany({
      where: { finding: { scanId } },
    });
    return new Map(rows.map((row) => [row.findingId, this.toResponse(row)]));
  }

  private async requestAnalysis(finding: FindingResponse): Promise<{
    model: string;
    explanation: string;
    probableCause: string;
    suggestedFix: string;
    improvements: string[];
  }> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'OpenAI is not configured. Automated detection remains available without AI analysis.',
      );
    }

    const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini';
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    try {
      const completion = await client.chat.completions.create({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You analyze Prevue automated test findings for developers. Use only the supplied verified facts and evidence excerpts. Do not invent findings, URLs, or verified root causes. Label uncertain conclusions as hypotheses. Return JSON with keys explanation, probableCause, suggestedFix, improvements (array of short strings covering UI/UX, responsiveness, performance, or optimization only when supported by the evidence).',
          },
          {
            role: 'user',
            content: JSON.stringify(redactValue(this.buildPromptPayload(finding))),
          },
        ],
      });

      const content = completion.choices[0]?.message?.content;
      if (content === undefined || content === null || content.trim() === '') {
        throw new ServiceUnavailableException('OpenAI returned an empty analysis.');
      }
      return { model, ...this.parseAnalysis(content) };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      throw new ServiceUnavailableException(
        error instanceof Error ? `OpenAI analysis failed: ${error.message}` : 'OpenAI analysis failed.',
      );
    }
  }

  private buildPromptPayload(finding: FindingResponse): Record<string, unknown> {
    return {
      verified: {
        title: finding.title,
        description: finding.description,
        severity: finding.severity,
        classification: finding.classification,
        module: finding.module,
        affectedUrl: finding.affectedUrl,
        expectedBehavior: finding.expectedBehavior,
        actualBehavior: finding.actualBehavior,
        reproductionSteps: finding.reproductionSteps,
        evidenceNotes: finding.evidenceNotes,
        assumptions: finding.assumptions,
        fingerprint: finding.fingerprint,
      },
      evidence: finding.evidence.slice(0, MAX_EVIDENCE_ITEMS).map((item) => ({
        type: item.type,
        relativePath: item.relativePath,
        contentType: item.contentType,
        available: item.available,
        excerpt: this.evidenceExcerpt(item),
      })),
    };
  }

  private evidenceExcerpt(item: FindingResponse['evidence'][number]): string | null {
    if (!item.available || item.contentType.startsWith('image/')) {
      return item.available ? `Image evidence stored at ${item.relativePath}.` : null;
    }
    const stored = resolveStoredEvidenceFile(item.relativePath);
    if (stored === null) {
      return null;
    }
    try {
      return redactAndTruncate(readFileSync(stored.absolutePath, 'utf8'), MAX_EVIDENCE_CHARS);
    } catch {
      return null;
    }
  }

  private parseAnalysis(content: string): {
    explanation: string;
    probableCause: string;
    suggestedFix: string;
    improvements: string[];
  } {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const explanation = typeof parsed.explanation === 'string' ? parsed.explanation.trim() : '';
    const probableCause = typeof parsed.probableCause === 'string' ? parsed.probableCause.trim() : '';
    const suggestedFix = typeof parsed.suggestedFix === 'string' ? parsed.suggestedFix.trim() : '';
    const improvements = Array.isArray(parsed.improvements)
      ? parsed.improvements.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    if (explanation.length === 0 || probableCause.length === 0 || suggestedFix.length === 0) {
      throw new ServiceUnavailableException('OpenAI returned an incomplete analysis.');
    }
    return { explanation, probableCause, suggestedFix, improvements };
  }

  private inputHash(finding: FindingResponse): string {
    return createHash('sha256')
      .update(
        JSON.stringify({
          id: finding.id,
          title: finding.title,
          actualBehavior: finding.actualBehavior,
          evidence: finding.evidence.map((item) => item.sha256),
        }),
      )
      .digest('hex');
  }

  private toResponse(row: {
    findingId: string;
    model: string;
    explanation: string;
    probableCause: string;
    suggestedFix: string;
    improvements: string;
    createdAt: Date;
    updatedAt: Date;
  }): FindingAnalysisResponse {
    let improvements: string[] = [];
    try {
      const parsed = JSON.parse(row.improvements) as unknown;
      if (Array.isArray(parsed)) {
        improvements = parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      improvements = [];
    }
    return {
      findingId: row.findingId,
      model: row.model,
      explanation: row.explanation,
      probableCause: row.probableCause,
      suggestedFix: row.suggestedFix,
      improvements,
      hypothesis: true,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
