import { Module } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AccessibilityTestingService } from './accessibility.service.js';

@Module({
  imports: [PrismaModule, BrowserModule],
  providers: [AccessibilityTestingService],
  exports: [AccessibilityTestingService],
})
export class AccessibilityTestingModule {}
