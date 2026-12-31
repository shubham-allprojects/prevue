import { Module } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { BrowserTestingService } from './browser-testing.service.js';

@Module({
  imports: [PrismaModule, BrowserModule],
  providers: [BrowserTestingService],
  exports: [BrowserTestingService],
})
export class BrowserTestingModule {}
