import { Injectable } from '@nestjs/common';
import { registeredTrafficOrigins } from '../applications/target-url.js';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { redactSecrets } from '../security/redact.js';
import {
  completedPagesFor,
  readCheckpoint,
  withCompletedPage,
  writeCheckpoint,
} from '../scans/scan-orchestration.js';
import { readScanBrowser } from '../browser/scan-browser.js';
import { browserEvidenceName, createTestResult } from '../scans/test-result-store.js';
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
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: { targetApplication: true },
    });
    const checkpoint = readCheckpoint(scan?.configSnapshot ?? '');
    const completed = new Set(completedPagesFor(scan?.configSnapshot ?? '', 'discovery'));
    const completedLinks: Record<string, string[]> = {};
    for (const url of completed) {
      if (checkpoint.discoveryLinks[url]) {
        completedLinks[url] = checkpoint.discoveryLinks[url];
      }
    }
    const allowedOrigins = registeredTrafficOrigins(
      startUrl,
      scan?.targetApplication.apiBaseUrl ?? null,
    );

    await this.crawler.crawl(
      startUrl,
      limits,
      async (route, links) => {
        await this.persistRoute(scanId, route);
        await this.persistRecoveryResult(scanId, route);
        await this.persistDiscoveryCheckpoint(scanId, route.url, links);
        if (onRoutePersisted) {
          await onRoutePersisted();
        }
      },
      { completedLinks },
      allowedOrigins,
      readScanBrowser(scan?.configSnapshot ?? ''),
    );
  }

  private async persistDiscoveryCheckpoint(
    scanId: string,
    url: string,
    links: string[],
  ): Promise<void> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      return;
    }
    const checkpoint = readCheckpoint(scan.configSnapshot);
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        configSnapshot: writeCheckpoint(scan.configSnapshot, {
          completedPages: withCompletedPage(scan.configSnapshot, 'discovery', url),
          discoveryLinks: { ...checkpoint.discoveryLinks, [url]: links },
          lastCheckpoint: `discovery:${url}`,
        }),
      },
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

  private async persistRecoveryResult(scanId: string, route: DiscoveredRouteDraft): Promise<void> {
    if (route.recoveredNavigation === undefined) {
      return;
    }
    await createTestResult(this.prisma, {
      scanId,
      checkId: 'runtime.navigation_recovered',
      target: route.url,
      outcome: 'potential_issue',
    });

    const recovered = route.recoveredNavigation;
    const observation = `Opening ${route.url} failed once (${recovered.failure}) and succeeded on attempt ${recovered.attempts}. The first failure was kept.`;
    const targetName = route.url.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
    await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'correlation',
      fileName: `${browserEvidenceName(readScanBrowser((await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? ''), `runtime.navigation_recovered-${targetName}`)}.json`,
      contents: Buffer.from(
        JSON.stringify({
          checkId: 'runtime.navigation_recovered',
          target: redactSecrets(route.url),
          routeUrl: redactSecrets(route.url),
          observation,
          steps: [`Open ${route.url}`, 'Retry the navigation once after a transient failure.'],
          originalFailure: recovered.failure,
          attempts: recovered.attempts,
        }),
        'utf8',
      ),
      contentType: 'application/json',
    });
  }
}
