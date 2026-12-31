import { isDuplicateFinding } from './ai-scan.dedupe.js';

describe('AI finding deduplication', () => {
  it('skips findings already covered by the standard scan', () => {
    expect(
      isDuplicateFinding(
        {
          title: 'form.required_validation failed for the contact form',
          affectedUrl: 'https://example.com/contact',
          actualBehavior: 'The empty form submitted.',
        },
        [
          {
            title: 'form.required_validation failed for https://example.com/contact',
            fingerprint: 'form.required_validation:https://example.com/contact',
            affectedUrl: 'https://example.com/contact',
          },
        ],
      ),
    ).toBe(true);
  });

  it('matches on URL, behaviour and fingerprint rather than title alone', () => {
    expect(
      isDuplicateFinding(
        {
          title: 'Checkout button does nothing',
          affectedUrl: 'https://example.com/cart',
          actualBehavior: 'The cart total stayed the same.',
        },
        [
          {
            title: 'Unrelated heading issue',
            fingerprint: 'console.error:https://example.com/other',
            affectedUrl: 'https://example.com/other',
          },
        ],
      ),
    ).toBe(false);
  });

  it('keeps a distinct workflow defect', () => {
    expect(
      isDuplicateFinding(
        {
          title: 'Clear list leaves the added item visible',
          affectedUrl: 'https://example.com/list',
          actualBehavior: 'The item remained after Clear.',
        },
        [
          {
            title: 'console.error failed for https://example.com/list',
            fingerprint: 'console.error:https://example.com/list',
            affectedUrl: 'https://example.com/list',
          },
        ],
      ),
    ).toBe(false);
  });
});
