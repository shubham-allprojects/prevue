import { buildFindingHandoff } from './handoff.js';

describe('finding handoff fields', () => {
  it('derives expected and actual behaviour from recorded API evidence', () => {
    const handoff = buildFindingHandoff({
      fingerprint: 'api.unexpected_status:GET http://127.0.0.1/api/fail',
      title: 'api.unexpected_status failed for GET http://127.0.0.1/api/fail.',
      classification: 'confirmed_defect',
      rootCause: 'api.unexpected_status failed according to recorded evidence.',
      evidenceNotes: ['Recorded api_exchange HTTP 500.'],
      reproductionSteps: ['Open the recorded target'],
      evidence: [
        {
          type: 'api_exchange',
          relativePath: 'scan/api.json',
          payload: {
            method: 'GET',
            url: 'http://127.0.0.1/api/fail',
            status: 500,
            failed: true,
          },
        },
      ],
    });

    expect(handoff.expectedBehavior).toContain('successful status');
    expect(handoff.actualBehavior).toContain('GET http://127.0.0.1/api/fail HTTP 500 failed');
    expect(handoff.affectedUrl).toBe('http://127.0.0.1/api/fail');
    expect(handoff.actualBehavior).toContain('HTTP 500');
    expect(handoff.suggestedFix).toContain('Suggestion:');
    expect(handoff.reproductionSteps.some((step) => step.includes('HTTP 500'))).toBe(true);
  });

  it('does not invent a suggested fix for an unknown check', () => {
    const handoff = buildFindingHandoff({
      fingerprint: 'custom.check:target',
      title: 'custom.check failed for target.',
      classification: 'confirmed_defect',
      rootCause: null,
      evidenceNotes: [],
      reproductionSteps: [],
      evidence: [],
    });

    expect(handoff.suggestedFix).toBeNull();
    expect(handoff.actualBehavior).toContain('No additional recorded observation was available.');
  });
});
