import { Module } from '@nestjs/common';
import { AccessibilityTestingModule } from '../accessibility/accessibility.module.js';
import { ApiTestingModule } from '../api-testing/api-testing.module.js';
import { AiScanModule } from '../ai-scan/ai-scan.module.js';
import { ApplicationsModule } from '../applications/applications.module.js';
import { BrowserTestingModule } from '../browser-testing/browser-testing.module.js';
import { CrossLayerModule } from '../cross-layer/cross-layer.module.js';
import { DiscoveryModule } from '../discovery/discovery.module.js';
import { FindingsModule } from '../findings/findings.module.js';
import { PerformanceTestingModule } from '../performance/performance.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RegressionModule } from '../regression/regression.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { SecurityTestingModule } from '../security/security.module.js';
import { ScanRetentionModule } from './scan-retention.module.js';
import { CrossBrowserCompareService } from '../browser-testing/cross-browser-compare.js';
import { ScanExecutionService } from './scan-execution.service.js';
import { ScanReadsService } from './scan-reads.service.js';
import { ScansController } from './scans.controller.js';
import { PublicScanQuotaService } from './public-scan-quota.service.js';
import { ScansService } from './scans.service.js';

@Module({
  imports: [
    PrismaModule,
    ApplicationsModule,
    BrowserTestingModule,
    AccessibilityTestingModule,
    PerformanceTestingModule,
    ApiTestingModule,
    CrossLayerModule,
    FindingsModule,
    RegressionModule,
    ReportsModule,
    ScanRetentionModule,
    SecurityTestingModule,
    AiScanModule,
    DiscoveryModule,
  ],
  controllers: [ScansController],
  providers: [
    ScanReadsService,
    ScanExecutionService,
    PublicScanQuotaService,
    ScansService,
    CrossBrowserCompareService,
  ],
  exports: [ScansService],
})
export class ScansModule {}
