import { Module } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module.js';
import { FindingsModule } from '../findings/findings.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScanControlModule } from '../scans/scan-control.module.js';
import { AiFindingStore } from './ai-finding-store.js';
import { AiInsightStore } from './ai-scan.insight-store.js';
import { AiScanService } from './ai-scan.service.js';

@Module({
  imports: [PrismaModule, BrowserModule, FindingsModule, ScanControlModule],
  providers: [AiFindingStore, AiInsightStore, AiScanService],
  exports: [AiScanService],
})
export class AiScanModule {}
