import { classifyOpenAiFailure } from './ai-scan.errors.js';
import { parsePlannerAction } from './ai-scan.planner.js';

describe('AI scan error classification', () => {
  it('classifies quota and billing failures without retrying them', () => {
    const error = classifyOpenAiFailure({
      status: 429,
      code: 'insufficient_quota',
      message: 'You exceeded your current quota',
    });
    expect(error.code).toBe('openai_quota');
  });

  it('classifies invalid keys, rate limits, and model errors', () => {
    expect(classifyOpenAiFailure({ status: 401, message: 'invalid_api_key' }).code).toBe(
      'openai_auth',
    );
    expect(classifyOpenAiFailure({ status: 429, message: 'rate_limit' }).code).toBe(
      'openai_rate_limit',
    );
    expect(classifyOpenAiFailure({ status: 404, message: 'The model does not exist' }).code).toBe(
      'openai_model',
    );
  });

  it('rejects incomplete structured findings', () => {
    expect(() => parsePlannerAction(JSON.stringify({ action: 'report', reason: 'bug' }))).toThrow(
      /required evidence fields/,
    );
  });
});
