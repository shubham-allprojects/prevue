import { Injectable, NotFoundException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { getEvidenceDir } from '../database/storage-paths.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import {
  evaluateCookies,
  evaluateDependencies,
  evaluateHeaders,
  evaluatePackageManifest,
  evaluateRedirect,
  evaluateTls,
  extractResourceUrls,
  findExternalNavigations,
  findMixedContent,
  type SecurityCheckResult,
} from './checks.js';
import { detectSecrets, redactSecrets } from './redact.js';
import { securityGet } from './security-fetch.js';
import { SecurityCancelledError, SecurityTimeoutError } from './security.errors.js';
import { inspectTls } from './tls-inspect.js';

@Injectable()
export class SecurityTestingService {
  private cancelled = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scanControl: ScanControl,
  ) {}

  cancel(): void {
    this.cancelled = true;
  }

  async execute(
    scanId: string,
    limits: DiscoveryLimits,
    onProgress?: (completed: number, total: number) => Promise<void>,
  ): Promise<void> {
    this.cancelled = this.scanControl.isCancelled();
    const startedAt = Date.now();
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: { targetApplication: true, discoveredRoutes: { orderBy: { createdAt: 'asc' } } },
    });
    if (scan === null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    const allowedOrigins = this.authorizedOrigins(scan.targetApplication.baseUrl, scan.targetApplication.apiBaseUrl);
    const routes =
      scan.discoveredRoutes.length > 0
        ? scan.discoveredRoutes.map((route) => route.url)
        : [scan.targetApplication.baseUrl];
    const total = routes.length + allowedOrigins.size + 2;
    let completed = 0;

    await this.recordResult(scanId, 'sec.audit', scan.targetApplication.baseUrl, 'pass');
    await this.inspectAuthorizedTls(scanId, allowedOrigins, limits.navigationTimeoutMs);
    completed += allowedOrigins.size;
    this.assertActive(startedAt, limits.executionTimeoutMs);
    if (onProgress) {
      await onProgress(completed, total);
    }

    for (const routeUrl of routes) {
      this.assertActive(startedAt, limits.executionTimeoutMs);
      await this.auditRoute(scanId, routeUrl, allowedOrigins, limits.navigationTimeoutMs);
      completed += 1;
      if (onProgress) {
        await onProgress(completed, total);
      }
    }

    await this.auditManifests(scanId, scan.targetApplication.baseUrl, allowedOrigins, limits.navigationTimeoutMs);
    completed += 1;
    await this.auditStoredLogs(scanId, routes[0] ?? scan.targetApplication.baseUrl);
    await this.auditStoredNetwork(scanId, routes);
    completed += 1;
    if (onProgress) {
      await onProgress(Math.min(completed, total), total);
    }
  }

  private async inspectAuthorizedTls(scanId: string, allowedOrigins: Set<string>, timeoutMs: number): Promise<void> {
    for (const origin of allowedOrigins) {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'https:') {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.tls.protocol',
            target: origin,
            outcome: 'untested',
            detail: 'TLS inspection applies only to authorized HTTPS targets.',
          },
        ]);
        continue;
      }
      try {
        const inspection = await inspectTls(
          parsed.hostname,
          parsed.port === '' ? 443 : Number(parsed.port),
          timeoutMs,
        );
        await this.persistResults(scanId, evaluateTls(origin, inspection, parsed.hostname));
      } catch (error) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.tls.protocol',
            target: origin,
            outcome: 'fail',
            detail: error instanceof Error ? error.message : 'TLS inspection failed.',
          },
        ]);
      }
    }
  }

  private async auditRoute(
    scanId: string,
    routeUrl: string,
    allowedOrigins: Set<string>,
    timeoutMs: number,
  ): Promise<void> {
    try {
      const response = await securityGet(routeUrl, allowedOrigins, timeoutMs);
      const headerResults = evaluateHeaders(response.url, response.headers);
      const cookieResults = evaluateCookies(response.url, response.setCookie);
      const redirectResults = evaluateRedirect(response.url, response.status, response.location, allowedOrigins);
      await this.persistResults(scanId, [...headerResults, ...cookieResults, ...redirectResults]);

      const redactedBody = redactSecrets(response.body);
      const secrets = detectSecrets(response.body);
      for (const secret of secrets) {
        await this.persistResults(scanId, [
          {
            checkId: secret.checkId,
            target: `${response.url}#${secret.kind}`,
            outcome: 'fail',
            detail: `A ${secret.kind} value was present in the response and has been redacted.`,
          },
        ]);
      }
      if (secrets.length === 0) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.sensitive.credential',
            target: response.url,
            outcome: 'pass',
            detail: 'No credential patterns were detected in the response body.',
          },
        ]);
      }

      const resources = extractResourceUrls(response.url, response.body);
      const mixed = findMixedContent(response.url, resources);
      if (!response.url.startsWith('https:')) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.mixed_content',
            target: response.url,
            outcome: 'untested',
            detail: 'Mixed-content checks apply to HTTPS pages.',
          },
        ]);
      } else if (mixed.length === 0) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.mixed_content',
            target: response.url,
            outcome: 'pass',
            detail: 'No mixed-content resource URLs were found.',
          },
        ]);
      } else {
        for (const resource of mixed) {
          await this.persistResults(scanId, [
            {
              checkId: 'sec.mixed_content',
              target: `${response.url}#${resource}`,
              outcome: 'fail',
              detail: `HTTPS page references insecure resource ${resource}.`,
            },
          ]);
        }
      }

      const external = findExternalNavigations(response.url, response.body, allowedOrigins);
      if (external.length === 0) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.navigation.external',
            target: response.url,
            outcome: 'pass',
            detail: 'No external navigation targets were found.',
          },
        ]);
      } else {
        for (const destination of external) {
          await this.persistResults(scanId, [
            {
              checkId: 'sec.navigation.external',
              target: `${response.url}#${destination}`,
              outcome: 'potential_issue',
              detail: `Page references an external destination ${new URL(destination).origin}. The destination was not requested.`,
            },
          ]);
        }
      }

      await this.persistResults(scanId, evaluateDependencies(response.url, response.body));
      await this.persistEvidence(scanId, `sec-response-${response.url}`, {
        url: response.url,
        status: response.status,
        headers: this.redactedHeaders(response.headers),
        cookies: response.setCookie.map((item) => redactSecrets(item.replace(/=([^;]+)/, '=[REDACTED:cookie]'))),
        body: redactedBody.slice(0, 4000),
      });
    } catch (error) {
      if (this.cancelled) {
        throw new SecurityCancelledError();
      }
      await this.persistResults(scanId, [
        {
          checkId: 'sec.audit',
          target: routeUrl,
          outcome: 'fail',
          detail: error instanceof Error ? error.message : 'Security route audit failed.',
        },
      ]);
    }
  }

  private async auditManifests(
    scanId: string,
    baseUrl: string,
    allowedOrigins: Set<string>,
    timeoutMs: number,
  ): Promise<void> {
    for (const path of ['/package.json', '/package-lock.json']) {
      const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
      try {
        const response = await securityGet(url, allowedOrigins, timeoutMs);
        await this.persistResults(scanId, evaluatePackageManifest(response.url, response.status, redactSecrets(response.body)));
        if (response.status >= 200 && response.status < 300) {
          await this.persistEvidence(scanId, `sec-manifest-${path}`, {
            url: response.url,
            status: response.status,
            body: redactSecrets(response.body).slice(0, 4000),
          });
        }
      } catch (error) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.dependency.manifest_exposed',
            target: url,
            outcome: 'error',
            detail: error instanceof Error ? error.message : 'Manifest check failed.',
          },
        ]);
      }
    }
  }

  private async auditStoredLogs(scanId: string, fallbackTarget: string): Promise<void> {
    const evidence = await this.prisma.evidence.findMany({
      where: { scanId, type: { in: ['console', 'network'] } },
    });
    for (const item of evidence) {
      const raw = this.readEvidence(item.relativePath);
      if (raw === null) {
        continue;
      }
      const secrets = detectSecrets(raw);
      for (const secret of secrets) {
        await this.persistResults(scanId, [
          {
            checkId: secret.checkId,
            target: `${fallbackTarget}#log:${secret.kind}`,
            outcome: 'fail',
            detail: `A ${secret.kind} value was present in stored ${item.type} logs and has been redacted.`,
          },
        ]);
        await this.persistEvidence(scanId, `sec-log-${item.relativePath}-${secret.kind}`, {
          source: item.relativePath,
          kind: secret.kind,
          excerpt: redactSecrets(raw).slice(0, 2000),
        });
      }
    }
  }

  private async auditStoredNetwork(scanId: string, routes: string[]): Promise<void> {
    const evidence = await this.prisma.evidence.findMany({ where: { scanId, type: 'network' } });
    const resourceUrls: string[] = [];
    for (const item of evidence) {
      const raw = this.readEvidence(item.relativePath);
      if (raw === null) {
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as { url?: string; pageUrl?: string };
        if (typeof parsed.url === 'string') {
          resourceUrls.push(parsed.url);
        }
      } catch {
        // Skip unreadable network evidence.
      }
    }
    for (const routeUrl of routes) {
      const mixed = findMixedContent(routeUrl, resourceUrls);
      for (const resource of mixed) {
        await this.persistResults(scanId, [
          {
            checkId: 'sec.mixed_content',
            target: `${routeUrl}#${resource}`,
            outcome: 'fail',
            detail: `HTTPS page loaded insecure resource ${resource}.`,
          },
        ]);
      }
    }
  }

  private async persistResults(scanId: string, results: SecurityCheckResult[]): Promise<void> {
    for (const result of results) {
      await this.recordResult(scanId, result.checkId, result.target, result.outcome);
      if (result.outcome === 'fail' || result.outcome === 'potential_issue' || result.outcome === 'error') {
        await this.persistEvidence(scanId, `sec-${result.checkId}-${result.target}`, {
          checkId: result.checkId,
          target: result.target,
          outcome: result.outcome,
          detail: redactSecrets(result.detail),
        });
      }
    }
  }

  private redactedHeaders(headers: Record<string, string>): Record<string, string> {
    const redacted: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (key === 'set-cookie' || key === 'cookie' || key === 'authorization') {
        redacted[key] = '[REDACTED]';
        continue;
      }
      redacted[key] = redactSecrets(value);
    }
    return redacted;
  }

  private authorizedOrigins(baseUrl: string, apiBaseUrl: string | null): Set<string> {
    const origins = new Set<string>([new URL(baseUrl).origin]);
    if (apiBaseUrl !== null) {
      origins.add(new URL(apiBaseUrl).origin);
    }
    return origins;
  }

  private readEvidence(relativePath: string): string | null {
    try {
      return readFileSync(resolve(getEvidenceDir(), relativePath), 'utf8');
    } catch {
      return null;
    }
  }

  private async persistEvidence(scanId: string, name: string, payload: unknown): Promise<void> {
    const stored = storeEvidenceFile(
      scanId,
      `${name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.json`,
      Buffer.from(JSON.stringify(payload), 'utf8'),
      'application/json',
    );
    try {
      await this.prisma.evidence.create({
        data: {
          scanId,
          type: 'snapshot',
          relativePath: stored.relativePath,
          sha256: stored.sha256,
          byteSize: stored.byteSize,
          contentType: stored.contentType,
          redacted: true,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  private async recordResult(
    scanId: string,
    checkId: string,
    target: string,
    outcome: 'pass' | 'fail' | 'error' | 'potential_issue' | 'untested',
  ): Promise<void> {
    try {
      await this.prisma.testResult.create({
        data: { scanId, checkId, target, outcome },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.cancelled || this.scanControl.isCancelled()) {
      throw new SecurityCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new SecurityTimeoutError();
    }
  }
}
