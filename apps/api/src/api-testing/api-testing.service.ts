import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TargetUrlValidationError } from '../applications/target-url.js';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { REDACTED_PREFIX, redactAndTruncate } from '../security/redact.js';
import { getEvidenceDir } from '../database/storage-paths.js';
import { Prisma, type FindingSeverity } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { resolveApiLimits } from './api-limits.js';
import { ApiTestingCancelledError, ApiTestingTimeoutError } from './api-testing.errors.js';
import { parseOpenApiDocument, validateRequiredFields } from './openapi.js';
import { assertAllowedApiUrl, safeGet } from './safe-fetch.js';

const SAFE_METHODS = new Set(['GET', 'HEAD']);

export type ObservedApiRequest = {
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
  contentType: string | null;
  resourceType?: string | null;
  source: 'browser' | 'direct' | 'openapi';
};

@Injectable()
export class ApiTestingService {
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
    options: {
      baseUrl: string;
      apiBaseUrl: string | null;
      openApiUrl?: string;
      executionTimeoutMs: number;
    },
    onProgress?: (completed: number, total: number) => Promise<void>,
  ): Promise<void> {
    this.cancelled = this.scanControl.isCancelled();
    const startedAt = Date.now();
    const limits = resolveApiLimits();
    const allowedOrigins = await this.buildAllowedOrigins(options.baseUrl, options.apiBaseUrl);
    const observed = await this.loadObservedRequests(scanId);
    const apiRoot = options.apiBaseUrl ?? new URL(options.baseUrl).origin;
    const openApiOperations = await this.loadOpenApiOperations(
      options.openApiUrl,
      apiRoot,
      allowedOrigins,
      limits,
    );

    const targets = this.buildTargets(observed, openApiOperations, apiRoot);
    const total = Math.max(targets.length, 1);
    let completed = 0;

    for (const target of targets) {
      this.assertActive(startedAt, options.executionTimeoutMs);
      await this.verifyTarget(scanId, target, allowedOrigins, limits, openApiOperations);
      completed += 1;
      if (onProgress) {
        await onProgress(completed, total);
      }
    }
  }

  private async verifyTarget(
    scanId: string,
    target: ObservedApiRequest,
    allowedOrigins: Set<string>,
    limits: ReturnType<typeof resolveApiLimits>,
    openApiOperations: Array<{ method: string; path: string; requiredFields: string[] }>,
  ): Promise<void> {
    const targetKey = `${target.method} ${target.url}`;

    try {
      await assertAllowedApiUrl(target.url, allowedOrigins);
    } catch (error) {
      await this.recordFailure(scanId, {
        checkId: 'api.blocked_destination',
        target: targetKey,
        title: 'API request targeted an unauthorized destination.',
        severity: 'high',
        evidence: { ...target, error: error instanceof Error ? error.message : 'blocked' },
      });
      return;
    }

    if (!SAFE_METHODS.has(target.method)) {
      await this.recordResult(scanId, 'api.mutating_skipped', targetKey, 'untested');
      if (target.status !== null && target.status >= 400) {
        await this.recordFailure(scanId, {
          checkId: 'api.unexpected_status',
          target: targetKey,
          title: `Observed ${target.method} request returned HTTP ${target.status}.`,
          severity: target.status >= 500 ? 'high' : 'medium',
          evidence: target,
        });
      }
      return;
    }

    // The observed URL held a secret that Prevue removed, so replaying it would fail for the wrong reason.
    if (target.url.includes(REDACTED_PREFIX)) {
      if (target.status !== null && target.status >= 400) {
        await this.recordFailure(scanId, {
          checkId: 'api.unexpected_status',
          target: targetKey,
          title: `API request returned HTTP ${target.status}.`,
          severity: target.status >= 500 ? 'high' : 'medium',
          evidence: target,
        });
      } else {
        await this.recordResult(scanId, 'api.unexpected_status', targetKey, 'untested');
      }
      return;
    }

    try {
      const response = await safeGet(target.url, allowedOrigins, limits);
      const evidence = {
        ...target,
        status: response.status,
        durationMs: response.durationMs,
        contentType: response.contentType,
        source: target.source === 'browser' ? 'direct' : target.source,
        truncated: response.truncated,
      };

      if (response.durationMs > limits.requestTimeoutMs) {
        await this.recordFailure(scanId, {
          checkId: 'api.timeout',
          target: targetKey,
          title: 'API request exceeded the configured timeout.',
          severity: 'medium',
          evidence,
        });
        return;
      }

      if (response.truncated) {
        await this.recordFailure(scanId, {
          checkId: 'api.response_too_large',
          target: targetKey,
          title: 'API response exceeded the configured size limit.',
          severity: 'medium',
          evidence,
        });
        return;
      }

      if (response.status >= 400) {
        await this.recordFailure(scanId, {
          checkId: 'api.unexpected_status',
          target: targetKey,
          title: `API request returned HTTP ${response.status}.`,
          severity: response.status >= 500 ? 'high' : 'medium',
          evidence: { ...evidence, body: redactAndTruncate(response.body, 2000) },
        });
        return;
      }

      const expectsJson =
        (response.contentType ?? '').includes('application/json') ||
        target.url.includes('/api/') ||
        openApiOperations.some((operation) => target.url.includes(operation.path));

      let parsed: unknown = null;
      if (expectsJson) {
        try {
          parsed = JSON.parse(response.body) as unknown;
        } catch {
          await this.recordFailure(scanId, {
            checkId: 'api.invalid_json',
            target: targetKey,
            title: 'API response was not valid JSON.',
            severity: 'high',
            evidence: { ...evidence, body: redactAndTruncate(response.body, 2000) },
          });
          return;
        }
      }

      const contract = openApiOperations.find(
        (operation) =>
          operation.method === target.method && this.pathMatches(target.url, operation.path),
      );
      if (contract !== undefined) {
        const missing = validateRequiredFields(parsed, contract.requiredFields);
        if (missing.length > 0) {
          await this.recordFailure(scanId, {
            checkId: 'api.missing_required_field',
            target: targetKey,
            title: `API response is missing required fields: ${missing.join(', ')}.`,
            severity: 'high',
            evidence: { ...evidence, missing, body: redactAndTruncate(response.body, 2000) },
          });
          return;
        }
      }

      await this.recordResult(scanId, 'api.unexpected_status', targetKey, 'pass');
      await this.storeExchange(scanId, targetKey, evidence);
    } catch (error) {
      if (error instanceof TargetUrlValidationError) {
        await this.recordFailure(scanId, {
          checkId: 'api.blocked_destination',
          target: targetKey,
          title: 'API request targeted an unauthorized destination.',
          severity: 'high',
          evidence: { ...target, error: error.message },
        });
        return;
      }
      const message = error instanceof Error ? error.message : 'API request failed.';
      const timedOut = message.toLowerCase().includes('timed out');
      await this.recordFailure(scanId, {
        checkId: timedOut ? 'api.timeout' : 'api.unreachable',
        target: targetKey,
        title: timedOut ? 'API request timed out.' : 'API endpoint was unreachable.',
        severity: 'high',
        evidence: { ...target, error: message },
      });
    }
  }

  private buildTargets(
    observed: ObservedApiRequest[],
    openApiOperations: Array<{ method: string; path: string; requiredFields: string[] }>,
    baseUrl: string,
  ): ObservedApiRequest[] {
    const targets = new Map<string, ObservedApiRequest>();
    for (const request of observed) {
      if (this.looksLikeApiRequest(request) || this.isUnauthorizedDestination(request.url, baseUrl)) {
        targets.set(`${request.method} ${request.url}`, request);
      }
    }

    const originBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    for (const operation of openApiOperations) {
      if (!SAFE_METHODS.has(operation.method)) {
        const url = new URL(operation.path.replace(/^\//, ''), originBase).toString();
        targets.set(`${operation.method} ${url}`, {
          method: operation.method,
          url,
          status: null,
          durationMs: null,
          contentType: null,
          source: 'openapi',
        });
        continue;
      }
      const url = new URL(operation.path.replace(/^\//, ''), originBase).toString();
      const key = `${operation.method} ${url}`;
      if (!targets.has(key)) {
        targets.set(key, {
          method: operation.method,
          url,
          status: null,
          durationMs: null,
          contentType: null,
          source: 'openapi',
        });
      }
    }

    return [...targets.values()];
  }

  private looksLikeApiRequest(request: ObservedApiRequest): boolean {
    const contentType = request.contentType ?? '';
    return (
      request.resourceType === 'fetch' ||
      request.resourceType === 'xhr' ||
      request.url.includes('/api/') ||
      contentType.includes('application/json') ||
      contentType.includes('application/problem+json')
    );
  }

  private isUnauthorizedDestination(url: string, baseUrl: string): boolean {
    try {
      return new URL(url).origin !== new URL(baseUrl).origin;
    } catch {
      return true;
    }
  }

  private pathMatches(url: string, path: string): boolean {
    try {
      return new URL(url).pathname === path || new URL(url).pathname.endsWith(path);
    } catch {
      return url.includes(path);
    }
  }

  private async loadObservedRequests(scanId: string): Promise<ObservedApiRequest[]> {
    const evidence = await this.prisma.evidence.findMany({
      where: { scanId, type: 'network' },
    });
    const observed: ObservedApiRequest[] = [];
    for (const item of evidence) {
      try {
        const raw = readFileSync(resolve(getEvidenceDir(), item.relativePath), 'utf8');
        observed.push(JSON.parse(raw) as ObservedApiRequest);
      } catch {
        // Skip unreadable network evidence and continue with remaining records.
      }
    }
    return observed;
  }

  private async loadOpenApiOperations(
    openApiUrl: string | undefined,
    baseUrl: string,
    allowedOrigins: Set<string>,
    limits: ReturnType<typeof resolveApiLimits>,
  ): Promise<Array<{ method: string; path: string; requiredFields: string[] }>> {
    if (openApiUrl === undefined || openApiUrl.trim() === '') {
      return [];
    }

    const resolved = new URL(openApiUrl, baseUrl).toString();
    const response = await safeGet(resolved, allowedOrigins, limits);
    return parseOpenApiDocument(response.body).operations;
  }

  private async buildAllowedOrigins(
    baseUrl: string,
    apiBaseUrl: string | null,
  ): Promise<Set<string>> {
    const origins = new Set<string>([new URL(baseUrl).origin]);
    if (apiBaseUrl !== null) {
      origins.add(new URL(apiBaseUrl).origin);
    }
    return origins;
  }

  private async recordFailure(
    scanId: string,
    failure: {
      checkId: string;
      target: string;
      title: string;
      severity: FindingSeverity;
      evidence: unknown;
    },
  ): Promise<void> {
    await this.recordResult(scanId, failure.checkId, failure.target, 'fail');
    const stored = await this.storeExchange(scanId, `${failure.checkId}-${failure.target}`, failure.evidence);
    const fingerprint = `${failure.checkId}:${failure.target}`;

    try {
      const finding = await this.prisma.finding.create({
        data: {
          scanId,
          fingerprint,
          classification: failure.checkId,
          module: 'api',
          severity: failure.severity,
          title: failure.title,
          status: 'open',
        },
      });
      if (stored !== null) {
        await this.prisma.evidence.update({
          where: { id: stored },
          data: { findingId: finding.id },
        });
      }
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
    outcome: 'pass' | 'fail' | 'untested',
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

  private async storeExchange(
    scanId: string,
    name: string,
    payload: unknown,
  ): Promise<string | null> {
    const fileName = `${name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.json`;
    const stored = storeEvidenceFile(
      scanId,
      fileName,
      Buffer.from(JSON.stringify(payload), 'utf8'),
      'application/json',
    );

    try {
      const evidence = await this.prisma.evidence.create({
        data: {
          scanId,
          type: 'api_exchange',
          relativePath: stored.relativePath,
          sha256: stored.sha256,
          byteSize: stored.byteSize,
          contentType: stored.contentType,
          redacted: true,
        },
      });
      return evidence.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.cancelled || this.scanControl.isCancelled()) {
      throw new ApiTestingCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new ApiTestingTimeoutError();
    }
  }
}
