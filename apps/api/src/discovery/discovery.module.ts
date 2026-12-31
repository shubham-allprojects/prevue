import { Module, forwardRef } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScansModule } from '../scans/scans.module.js';
import { DiscoveryController } from './discovery.controller.js';
import { DiscoveryCrawler } from './discovery-crawler.js';
import { DiscoveryService } from './discovery.service.js';

@Module({
  imports: [PrismaModule, BrowserModule, forwardRef(() => ScansModule)],
  controllers: [DiscoveryController],
  providers: [DiscoveryService, DiscoveryCrawler],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
