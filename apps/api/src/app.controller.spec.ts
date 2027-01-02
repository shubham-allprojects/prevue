import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { MetricsService } from './common/metrics.service.js';
import { PrismaService } from './prisma/prisma.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    vi.stubEnv('IS_LOCAL', 'false');
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        MetricsService,
        {
          provide: PrismaService,
          useValue: {
            evidenceDir: process.cwd(),
            $queryRaw: async () => [{ '1': 1 }],
            appIdentity: {
              findUnique: async () => ({ id: 'prevue', ownerName: 'Shubham Parab' }),
            },
          },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('health', () => {
    it('reports application, database and storage health', async () => {
      await expect(appController.getHealth({ status: () => undefined } as never)).resolves.toEqual({
        status: 'ok',
        service: 'prevue-api',
        application: { status: 'ok' },
        database: { status: 'ok' },
        storage: { status: 'ok' },
      });
    });
  });

  describe('metrics', () => {
    it('returns request counts and memory use', async () => {
      const metrics = await appController.getMetrics();
      expect(metrics.service).toBe('prevue-api');
      expect(metrics.requests.total).toBeGreaterThanOrEqual(0);
      expect(metrics.memory.rssBytes).toBeGreaterThan(0);
      expect(metrics.database.queryDurationMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe('owner', () => {
    it('should return the stored owner identity', async () => {
      await expect(appController.getOwner()).resolves.toEqual({
        name: 'Shubham Parab',
        label: 'Owner: Shubham Parab',
        publicDemo: false,
        aiScanEnabled: false,
      });
    });
  });
});
