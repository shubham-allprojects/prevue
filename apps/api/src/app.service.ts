import { Injectable, Logger } from '@nestjs/common';
import { accessSync, constants } from 'node:fs';
import { isAiScanEnabled } from './common/public-mode.js';
import { PrismaService } from './prisma/prisma.service.js';
import { describeFailure } from './scans/scan-failure.js';

type DependencyStatus = {
  status: 'ok' | 'error';
  detail?: string;
};

export type HealthResponse = {
  status: 'ok' | 'error';
  service: string;
  application: { status: 'ok' };
  database: DependencyStatus;
  storage: DependencyStatus;
};

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getHealth(): Promise<HealthResponse> {
    const database = await this.checkDatabase();
    const storage = this.checkStorage();
    const healthy = database.status === 'ok' && storage.status === 'ok';
    return {
      status: healthy ? 'ok' : 'error',
      service: 'prevue-api',
      application: { status: 'ok' },
      database,
      storage,
    };
  }

  async getOwner(): Promise<{
    name: string;
    label: string;
    publicDemo: boolean;
    aiScanEnabled: boolean;
  }> {
    const identity = await this.prisma.appIdentity.findUnique({ where: { id: 'prevue' } });
    const name = identity?.ownerName ?? 'Shubham Parab';
    return {
      name,
      label: `Owner: ${name}`,
      publicDemo: process.env.PREVUE_PUBLIC === '1',
      aiScanEnabled: isAiScanEnabled(),
    };
  }

  private async checkDatabase(): Promise<DependencyStatus> {
    try {
      const startedAt = Date.now();
      await this.prisma.$queryRaw`SELECT 1`;
      const queryDurationMs = Date.now() - startedAt;
      if (queryDurationMs >= 100) {
        this.logger.warn(`Database health query took ${queryDurationMs} ms.`);
      }
      return { status: 'ok' };
    } catch (error) {
      this.logger.error(`Database health check failed. ${describeFailure(error)}`);
      return { status: 'error', detail: 'The database did not answer.' };
    }
  }

  private checkStorage(): DependencyStatus {
    try {
      accessSync(this.prisma.evidenceDir, constants.R_OK | constants.W_OK);
      return { status: 'ok' };
    } catch (error) {
      this.logger.error(`Storage health check failed. ${describeFailure(error)}`);
      return { status: 'error', detail: 'The evidence directory is unavailable.' };
    }
  }
}
