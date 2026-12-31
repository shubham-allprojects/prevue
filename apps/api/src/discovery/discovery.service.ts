import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DiscoveryCrawler, type DiscoveredRouteDraft } from './discovery-crawler.js';
import type { DiscoveryLimits } from './discovery-limits.js';

@Injectable()
export class DiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crawler: DiscoveryCrawler,
  ) {}

  isBrowserOpen(): boolean {
    return this.crawler.isBrowserOpen();
  }

  async cancel(): Promise<void> {
    await this.crawler.cancel();
  }

  resetCancellation(): void {
    this.crawler.resetCancellation();
  }

  async execute(
    scanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    onRoutePersisted?: () => Promise<void>,
  ): Promise<void> {
    await this.crawler.crawl(startUrl, limits, async (route) => {
      await this.persistRoute(scanId, route);
      if (onRoutePersisted) {
        await onRoutePersisted();
      }
    });
  }

  private async persistRoute(scanId: string, route: DiscoveredRouteDraft): Promise<void> {
    const storedRoute = await this.prisma.discoveredRoute.upsert({
      where: {
        scanId_url: {
          scanId,
          url: route.url,
        },
      },
      update: {
        httpStatus: route.httpStatus,
        title: route.title,
      },
      create: {
        scanId,
        url: route.url,
        httpStatus: route.httpStatus,
        title: route.title,
        discoverySource: route.discoverySource,
      },
    });

    for (const element of route.elements) {
      try {
        await this.prisma.discoveredElement.create({
          data: {
            scanId,
            routeId: storedRoute.id,
            role: element.role,
            name: element.name,
            selectorHint: element.selectorHint,
            isInteractive: element.isInteractive,
          },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
      }
    }
  }
}
