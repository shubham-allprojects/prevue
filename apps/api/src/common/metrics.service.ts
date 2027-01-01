import { Injectable } from '@nestjs/common';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { getSqliteDatabasePath } from '../database/storage-paths.js';
import { PrismaService } from '../prisma/prisma.service.js';

type RouteMetrics = {
  requests: number;
  errors: number;
  totalDurationMs: number;
  maxDurationMs: number;
};

export type MetricsSnapshot = {
  service: string;
  uptimeSeconds: number;
  memory: {
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
  };
  requests: {
    total: number;
    errors: number;
    errorRate: number;
    averageDurationMs: number;
  };
  database: {
    queryDurationMs: number;
    databaseBytes: number;
  };
  backup: {
    latestBackupAt: string | null;
  };
  routes: Array<{
    method: string;
    path: string;
    requests: number;
    errors: number;
    averageDurationMs: number;
    maxDurationMs: number;
  }>;
};

@Injectable()
export class MetricsService {
  private readonly startedAt = Date.now();
  private total = 0;
  private errors = 0;
  private totalDurationMs = 0;
  private readonly routes = new Map<string, RouteMetrics>();

  constructor(private readonly prisma: PrismaService) {}

  record(method: string, path: string, statusCode: number, durationMs: number): void {
    this.total += 1;
    this.totalDurationMs += durationMs;
    if (statusCode >= 400) {
      this.errors += 1;
    }
    const key = `${method} ${path}`;
    const current = this.routes.get(key) ?? {
      requests: 0,
      errors: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
    };
    current.requests += 1;
    current.totalDurationMs += durationMs;
    current.maxDurationMs = Math.max(current.maxDurationMs, durationMs);
    if (statusCode >= 400) {
      current.errors += 1;
    }
    this.routes.set(key, current);
  }

  async snapshot(): Promise<MetricsSnapshot> {
    const memory = process.memoryUsage();
    return {
      service: 'prevue-api',
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      memory: {
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
      },
      requests: {
        total: this.total,
        errors: this.errors,
        errorRate: this.total === 0 ? 0 : Number((this.errors / this.total).toFixed(4)),
        averageDurationMs:
          this.total === 0 ? 0 : Number((this.totalDurationMs / this.total).toFixed(2)),
      },
      database: {
        queryDurationMs: await this.measureDatabaseQuery(),
        databaseBytes: readDatabaseBytes(),
      },
      backup: {
        latestBackupAt: readLatestBackupAt(),
      },
      routes: [...this.routes.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => {
          const space = key.indexOf(' ');
          return {
            method: key.slice(0, space),
            path: key.slice(space + 1),
            requests: value.requests,
            errors: value.errors,
            averageDurationMs: Number((value.totalDurationMs / value.requests).toFixed(2)),
            maxDurationMs: Number(value.maxDurationMs.toFixed(2)),
          };
        }),
    };
  }

  private async measureDatabaseQuery(): Promise<number> {
    const startedAt = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      return -1;
    }
    return Date.now() - startedAt;
  }
}

function readDatabaseBytes(): number {
  try {
    return statSync(getSqliteDatabasePath()).size;
  } catch {
    return 0;
  }
}

function readLatestBackupAt(): string | null {
  const destination = resolve(
    process.env.PREVUE_BACKUP_DIR?.trim() || resolve(homedir(), 'PrevueBackups'),
  );
  if (!existsSync(destination)) {
    return null;
  }
  try {
    const latest = readdirSync(destination, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('prevue-backup-'))
      .map((entry) => statSync(resolve(destination, entry.name)).mtime)
      .sort((left, right) => right.getTime() - left.getTime())[0];
    return latest === undefined ? null : latest.toISOString();
  } catch {
    return null;
  }
}
