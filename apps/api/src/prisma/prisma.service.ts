import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { config as loadEnv } from 'dotenv';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  ensureStorageDirectories,
  getEvidenceDir,
  resolveSqliteDatabaseUrl,
} from '../database/storage-paths.js';

loadEnv();

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  readonly evidenceDir: string;

  constructor() {
    ensureStorageDirectories();
    const adapter = new PrismaBetterSqlite3({
      url: resolveSqliteDatabaseUrl(),
    });
    super({ adapter });
    this.evidenceDir = getEvidenceDir();
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.appIdentity.upsert({
      where: { id: 'prevue' },
      update: { ownerName: 'Shubham Parab' },
      create: { id: 'prevue', ownerName: 'Shubham Parab' },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
