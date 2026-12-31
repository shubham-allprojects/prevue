import { OpenAiAnalysisService } from './openai.service.js';

describe('OpenAI analysis configuration', () => {
  const originalKey = process.env.OPENAI_API_KEY;

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalKey;
    }
  });

  it('keeps OpenAI analysis dormant so detection can continue without AI', () => {
    process.env.OPENAI_API_KEY = 'test-key';
    const service = new OpenAiAnalysisService({} as never, {} as never);
    expect(service.isConfigured()).toBe(false);
  });
});
