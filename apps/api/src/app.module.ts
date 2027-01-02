import { Module, ValidationPipe, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { MetricsInterceptor } from './common/metrics.interceptor.js';
import { MetricsService } from './common/metrics.service.js';
import { AiScanModule } from './ai-scan/ai-scan.module.js';
import { AccessibilityTestingModule } from './accessibility/accessibility.module.js';
import { ApiTestingModule } from './api-testing/api-testing.module.js';
import { ApplicationsModule } from './applications/applications.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { BrowserTestingModule } from './browser-testing/browser-testing.module.js';
import { localAccessMiddleware } from './common/local-access.js';
import { opsEndpointsMiddleware } from './common/ops-endpoints.js';
import { rateLimitMiddleware } from './common/rate-limit.js';
import { requestContextMiddleware } from './common/request-context.js';
import { securityHeadersMiddleware } from './common/security-headers.js';
import { CrossLayerModule } from './cross-layer/cross-layer.module.js';
import { DiscoveryModule } from './discovery/discovery.module.js';
import { FindingsModule } from './findings/findings.module.js';
import { PerformanceTestingModule } from './performance/performance.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RegressionModule } from './regression/regression.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ScanControlModule } from './scans/scan-control.module.js';
import { ScansModule } from './scans/scans.module.js';
import { SecurityTestingModule } from './security/security.module.js';

@Module({
  imports: [
    PrismaModule,
    ScanControlModule,
    ApplicationsModule,
    DiscoveryModule,
    BrowserTestingModule,
    AccessibilityTestingModule,
    PerformanceTestingModule,
    ApiTestingModule,
    CrossLayerModule,
    FindingsModule,
    RegressionModule,
    ReportsModule,
    SecurityTestingModule,
    AiScanModule,
    ScansModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    MetricsService,
    {
      provide: APP_INTERCEPTOR,
      useClass: MetricsInterceptor,
    },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(
        securityHeadersMiddleware,
        requestContextMiddleware,
        localAccessMiddleware,
        opsEndpointsMiddleware,
        rateLimitMiddleware,
      )
      .forRoutes('{*path}');
  }
}
