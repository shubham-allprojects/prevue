import { Module } from '@nestjs/common';
import { FindingsModule } from '../findings/findings.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScanRetentionService } from './scan-retention.service.js';

@Module({
  imports: [PrismaModule, FindingsModule],
  providers: [ScanRetentionService],
  exports: [ScanRetentionService],
})
export class ScanRetentionModule {}
