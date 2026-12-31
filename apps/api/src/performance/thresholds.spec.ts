import { evaluateThresholds, metric } from './thresholds.js';

describe('performance thresholds', () => {
  it('passes measured values within laboratory thresholds', () => {
    const results = evaluateThresholds([
      metric('largest-contentful-paint', 1200, 'ms'),
      metric('cumulative-layout-shift', 0.01, 'score'),
      metric('total-blocking-time', 50, 'ms'),
      metric('first-contentful-paint', 800, 'ms'),
      metric('interaction-to-next-paint', null, 'ms'),
      metric('performance-score', 0.96, 'score'),
    ]);

    expect(results.find((item) => item.checkId === 'perf.lcp')?.outcome).toBe('pass');
    expect(results.find((item) => item.checkId === 'perf.inp')?.outcome).toBe('untested');
    expect(results.find((item) => item.checkId === 'perf.score')?.outcome).toBe('pass');
  });

  it('fails significant laboratory metric breaches and keeps unavailable metrics untested', () => {
    const results = evaluateThresholds([
      metric('largest-contentful-paint', 4200, 'ms'),
      metric('cumulative-layout-shift', 0.02, 'score'),
      metric('total-blocking-time', 40, 'ms'),
      metric('first-contentful-paint', 3600, 'ms'),
      metric('interaction-to-next-paint', undefined, 'ms'),
      metric('performance-score', 0.41, 'score'),
    ]);

    expect(results.find((item) => item.checkId === 'perf.lcp')).toMatchObject({
      outcome: 'fail',
      severity: 'high',
    });
    expect(results.find((item) => item.checkId === 'perf.fcp')?.outcome).toBe('fail');
    expect(results.find((item) => item.checkId === 'perf.score')?.severity).toBe('high');
    expect(results.find((item) => item.checkId === 'perf.inp')?.outcome).toBe('untested');
  });
});
