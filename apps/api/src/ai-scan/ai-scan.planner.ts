import OpenAI from 'openai';
import {
  estimateOpenAiCostUsd,
  readOpenAiApiKey,
  readOpenAiModel,
} from '../openai/openai-config.js';
import { redactValue } from '../security/redact.js';
import { AiScanError, classifyOpenAiFailure } from './ai-scan.errors.js';
import type { AiObservation, AiPlannerAction, AiProposedFinding } from './ai-scan.types.js';

const ACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'elementId', 'url', 'valueKind', 'reason', 'finding'],
  properties: {
    action: { type: 'string', enum: ['navigate', 'click', 'fill', 'submit', 'report', 'stop'] },
    elementId: { type: ['string', 'null'] },
    url: { type: ['string', 'null'] },
    valueKind: { type: ['string', 'null'], enum: ['valid', 'invalid', 'empty', null] },
    reason: { type: 'string' },
    finding: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: [
            'title',
            'severity',
            'classification',
            'expectedBehavior',
            'actualBehavior',
            'reproductionSteps',
            'suggestedFix',
          ],
          properties: {
            title: { type: 'string' },
            severity: {
              type: 'string',
              enum: ['critical', 'high', 'medium', 'low', 'informational'],
            },
            classification: { type: 'string', enum: ['confirmed_defect', 'potential_issue'] },
            expectedBehavior: { type: 'string' },
            actualBehavior: { type: 'string' },
            reproductionSteps: { type: 'array', items: { type: 'string' } },
            suggestedFix: { type: ['string', 'null'] },
          },
        },
      ],
    },
  },
} as const;

export type PlannerUsage = {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
};

export type PlannerResult = {
  action: AiPlannerAction;
  usage: PlannerUsage;
  model: string;
};

export class AiScanPlanner {
  private client: OpenAI | null = null;
  private readonly cache = new Map<string, AiPlannerAction>();

  constructor(private readonly requestFn?: (input: PlannerRequest) => Promise<PlannerResult>) {}

  cached(fingerprint: string): AiPlannerAction | undefined {
    return this.cache.get(fingerprint);
  }

  remember(fingerprint: string, action: AiPlannerAction): void {
    if (this.cache.size >= 16) {
      const first = this.cache.keys().next().value;
      if (first !== undefined) {
        this.cache.delete(first);
      }
    }
    this.cache.set(fingerprint, action);
  }

  async plan(input: PlannerRequest): Promise<PlannerResult> {
    if (process.env.AI_SCAN_SCRIPTED === '1') {
      return scriptedPlan(input);
    }
    if (this.requestFn) {
      return this.requestFn(input);
    }
    return this.requestOpenAi(input);
  }

  private async requestOpenAi(input: PlannerRequest): Promise<PlannerResult> {
    const apiKey = readOpenAiApiKey();
    if (apiKey === null) {
      throw new AiScanError(
        'openai_not_configured',
        'AI Advanced Scanning is unavailable because OpenAI is not configured.',
      );
    }
    const model = readOpenAiModel();
    this.client ??= new OpenAI({ apiKey, maxRetries: 0, timeout: 20_000 });

    try {
      const completion = await this.client.chat.completions.create({
        model,
        temperature: 0.1,
        max_tokens: input.maxOutputTokens,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'ai_scan_action',
            strict: true,
            schema: ACTION_SCHEMA,
          },
        },
        messages: [
          {
            role: 'system',
            content:
              'You are Prevue AI Advanced Scan. Use the supplied understanding, observation, dialogs, alerts and selected tabs. Choose the next safe action that advances a real user workflow, combination, or ambiguous state that Standard Scan may miss. Investigate console or network failures before reporting. Never request purchases, payments, account deletion, password changes, logout, or real personal data. Do not repeat a completed Standard Scan check unless new evidence appeared. Report a finding only when the observation already shows a reproducible problem, and distinguish confirmed defects from possible problems. Network entries marked blocked were stopped by Prevue itself, so never report them or their effects. If evidence is incomplete, keep exploring or stop. Return JSON only.',
          },
          {
            role: 'user',
            content: buildPlannerPrompt(input),
          },
        ],
      });

      const content = completion.choices[0]?.message?.content;
      if (content === undefined || content === null || content.trim() === '') {
        throw new AiScanError('openai_service', 'OpenAI returned an empty exploration plan.');
      }
      const inputTokens = completion.usage?.prompt_tokens ?? 0;
      const outputTokens = completion.usage?.completion_tokens ?? 0;
      return {
        action: parsePlannerAction(content),
        model,
        usage: {
          inputTokens,
          outputTokens,
          estimatedCostUsd: estimateOpenAiCostUsd(model, inputTokens, outputTokens),
        },
      };
    } catch (error) {
      throw classifyOpenAiFailure(error);
    }
  }
}

export type PlannerRequest = {
  origin: string;
  observation: AiObservation;
  existingFindingTitles: string[];
  understanding?: {
    purpose: string;
    journeys: string[];
    pages: string[];
  };
  recentActions: string[];
  remainingInteractions: number;
  remainingPages: number;
  maxOutputTokens: number;
  scriptedStep?: number;
};

// Everything OpenAI receives about the application passes through redaction here.
export function buildPlannerPrompt(input: PlannerRequest): string {
  return JSON.stringify(
    redactValue({
      origin: input.origin,
      remainingInteractions: input.remainingInteractions,
      remainingPages: input.remainingPages,
      existingFindingTitles: input.existingFindingTitles.slice(0, 12),
      understanding: input.understanding ?? null,
      recentActions: input.recentActions.slice(-6),
      observation: input.observation,
    }),
  );
}

export function parsePlannerAction(raw: string): AiPlannerAction {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new AiScanError('openai_service', 'OpenAI returned an invalid exploration plan.');
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new AiScanError('openai_service', 'OpenAI returned an invalid exploration plan.');
  }
  const value = parsed as Record<string, unknown>;
  const action = value.action;
  if (
    action !== 'navigate' &&
    action !== 'click' &&
    action !== 'fill' &&
    action !== 'submit' &&
    action !== 'report' &&
    action !== 'stop'
  ) {
    throw new AiScanError('openai_service', 'OpenAI returned an unsupported exploration action.');
  }
  const reason =
    typeof value.reason === 'string' && value.reason.trim().length > 0
      ? value.reason.trim()
      : 'Continue exploration.';
  const finding = action === 'report' ? parseFinding(value.finding) : undefined;
  if (action === 'report' && finding === undefined) {
    throw new AiScanError(
      'openai_service',
      'OpenAI reported a finding without the required evidence fields.',
    );
  }
  return {
    action,
    reason,
    ...(typeof value.elementId === 'string' ? { elementId: value.elementId } : {}),
    ...(typeof value.url === 'string' ? { url: value.url } : {}),
    ...(value.valueKind === 'valid' || value.valueKind === 'invalid' || value.valueKind === 'empty'
      ? { valueKind: value.valueKind }
      : {}),
    ...(finding ? { finding } : {}),
  };
}

function parseFinding(value: unknown): AiProposedFinding | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const finding = value as Record<string, unknown>;
  const title = readRequired(finding.title);
  const expectedBehavior = readRequired(finding.expectedBehavior);
  const actualBehavior = readRequired(finding.actualBehavior);
  const steps = Array.isArray(finding.reproductionSteps)
    ? finding.reproductionSteps.filter(
        (step): step is string => typeof step === 'string' && step.trim().length > 0,
      )
    : [];
  if (
    title === null ||
    expectedBehavior === null ||
    actualBehavior === null ||
    steps.length === 0
  ) {
    return undefined;
  }
  const severity =
    finding.severity === 'critical' ||
    finding.severity === 'high' ||
    finding.severity === 'medium' ||
    finding.severity === 'low' ||
    finding.severity === 'informational'
      ? finding.severity
      : 'medium';
  const classification =
    finding.classification === 'potential_issue' ? 'potential_issue' : 'confirmed_defect';
  return {
    title,
    severity,
    classification,
    expectedBehavior,
    actualBehavior,
    reproductionSteps: steps.slice(0, 8),
    ...(typeof finding.suggestedFix === 'string' ? { suggestedFix: finding.suggestedFix } : {}),
  };
}

function readRequired(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function scriptedPlan(input: PlannerRequest): PlannerResult {
  const step = input.scriptedStep ?? 0;
  const email = input.observation.elements.find((element) => /email/i.test(element.name));
  const submit = input.observation.elements.find((element) =>
    /send|submit|save/i.test(element.name),
  );
  const nextLink = input.observation.elements.find(
    (element) => element.role === 'link' && element.href !== null && !element.unsafe,
  );
  let action: AiPlannerAction = { action: 'stop', reason: 'Scripted exploration finished.' };
  if (step === 0 && email) {
    action = {
      action: 'fill',
      elementId: email.id,
      valueKind: 'invalid',
      reason: 'Start the form workflow with an invalid email.',
    };
  } else if (step === 1 && submit) {
    action = { action: 'click', elementId: submit.id, reason: 'Submit the invalid form workflow.' };
  } else if (step === 2 && /thanks|received|success/i.test(input.observation.visibleText)) {
    action = {
      action: 'report',
      reason: 'The form accepted an invalid email.',
      finding: {
        title: 'Contact form accepts an invalid email address',
        severity: 'medium',
        classification: 'confirmed_defect',
        expectedBehavior:
          'The form should reject an invalid email address and keep the user on the form.',
        actualBehavior: 'The form showed a success message after an invalid email was submitted.',
        reproductionSteps: [
          `Open ${input.observation.url}`,
          'Enter not-an-email in the email field',
          'Submit the form',
          'Observe the success message',
        ],
        suggestedFix: 'Validate the email format before accepting the form.',
      },
    };
  } else if (step === 3 && email) {
    action = {
      action: 'fill',
      elementId: email.id,
      valueKind: 'valid',
      reason: 'Correct the invalid value and continue the same workflow.',
    };
  } else if (step === 4 && submit) {
    action = { action: 'click', elementId: submit.id, reason: 'Submit the corrected form.' };
  } else if (step === 5 && nextLink?.href) {
    action = {
      action: 'navigate',
      url: nextLink.href,
      reason: 'Explore a related page after the form workflow.',
    };
  }
  return {
    action,
    model: 'scripted-planner',
    usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
  };
}
