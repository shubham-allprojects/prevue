import { HttpException } from '@nestjs/common';
import { PublicScanQuotaService } from './public-scan-quota.service.js';
import { requestContextMiddleware } from '../common/request-context.js';

function withIp<T>(ip: string, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    requestContextMiddleware(
      { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': ip } } as never,
      {} as never,
      () => {
        work().then(resolve, reject);
      },
    );
  });
}

describe('PublicScanQuotaService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not record local scans', async () => {
    const prisma = { scanSubmission: { deleteMany: vi.fn(), findMany: vi.fn(), create: vi.fn() } };
    const service = new PublicScanQuotaService(prisma as never);
    await expect(service.assertCanStart(prisma as never)).resolves.toBeNull();
    expect(prisma.scanSubmission.findMany).not.toHaveBeenCalled();
  });

  it('rejects a sixth scan from the same IP', async () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    const prisma = {
      scanSubmission: {
        deleteMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue(
          Array.from({ length: 5 }, (_, index) => ({
            createdAt: new Date(Date.now() - (index + 2) * 120_000),
            scanId: `scan-${index}`,
          })),
        ),
        create: vi.fn(),
      },
      scan: { findFirst: vi.fn() },
    };
    const service = new PublicScanQuotaService(prisma as never);
    await expect(
      withIp('203.0.113.9', () => service.assertCanStart(prisma as never)),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('rejects a scan during the cooldown window', async () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    const prisma = {
      scanSubmission: {
        deleteMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([{ createdAt: new Date(), scanId: 'scan-1' }]),
        create: vi.fn(),
      },
      scan: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const service = new PublicScanQuotaService(prisma as never);
    await expect(
      withIp('203.0.113.9', () => service.assertCanStart(prisma as never)),
    ).rejects.toMatchObject({ status: 429 });
  });
});
