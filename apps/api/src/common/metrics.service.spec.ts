import { MetricsService } from './metrics.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('MetricsService', () => {
  it('counts requests, errors, durations and memory', async () => {
    const metrics = new MetricsService({
      $queryRaw: async () => [{ '1': 1 }],
    } as unknown as PrismaService);
    metrics.record('GET', '/health', 200, 10);
    metrics.record('GET', '/scans', 500, 30);

    const snapshot = await metrics.snapshot();
    expect(snapshot.requests.total).toBe(2);
    expect(snapshot.requests.errors).toBe(1);
    expect(snapshot.requests.errorRate).toBe(0.5);
    expect(snapshot.requests.averageDurationMs).toBe(20);
    expect(snapshot.memory.rssBytes).toBeGreaterThan(0);
    expect(snapshot.database.queryDurationMs).toBeGreaterThanOrEqual(0);
    expect(snapshot.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', path: '/health', requests: 1, errors: 0 }),
        expect.objectContaining({ method: 'GET', path: '/scans', requests: 1, errors: 1 }),
      ]),
    );
  });
});
