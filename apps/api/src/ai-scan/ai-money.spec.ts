import { microsToUsd, usdToMicros } from './ai-money.js';

describe('AI money conversion', () => {
  it('stores USD as integer micros and converts back', () => {
    expect(usdToMicros(0.05)).toBe(50_000);
    expect(usdToMicros(0.0000004)).toBe(0);
    expect(usdToMicros(0.0000006)).toBe(1);
    expect(microsToUsd(50_000)).toBe(0.05);
  });
});
