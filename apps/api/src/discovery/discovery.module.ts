import { Module } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DiscoveryCrawler } from './discovery-crawler.js';
import { DiscoveryService } from './discovery.service.js';

@Module({
  imports: [PrismaModule, BrowserModule],
  providers: [DiscoveryService, DiscoveryCrawler],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
