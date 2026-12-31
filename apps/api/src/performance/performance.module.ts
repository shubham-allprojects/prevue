import { Module } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PerformanceTestingService } from './performance.service.js';

@Module({
  imports: [PrismaModule, BrowserModule],
  providers: [PerformanceTestingService],
  exports: [PerformanceTestingService],
})
export class PerformanceTestingModule {}
