import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScanRetentionService } from './scan-retention.service.js';

@Module({
  imports: [PrismaModule],
  providers: [ScanRetentionService],
  exports: [ScanRetentionService],
})
export class ScanRetentionModule {}
