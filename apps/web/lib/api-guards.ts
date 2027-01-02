import type {
  Application,
  Finding,
  FindingEvidence,
  FindingFilterOptions,
  Owner,
  PaginatedResult,
  PaginatedScans,
  RecycleBinCount,
  RecycleBinPage,
  RecycledScanSummary,
  ScanSummary,
} from '@/lib/api-types';

/** Confirms that a response has the fields Prevue reads before it is used. */
export type ResponseGuard<T> = (value: unknown) => value is T;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasStrings(value: JsonObject, keys: string[]): boolean {
  return keys.every((key) => typeof value[key] === 'string');
}

function hasCounts(value: JsonObject, keys: string[]): boolean {
  return keys.every((key) => Number.isFinite(value[key]));
}

function isEmptyOr(value: unknown, type: 'string' | 'number'): boolean {
  return value === undefined || value === null || typeof value === type;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isListOf<T>(value: unknown, isItem: ResponseGuard<T>): value is T[] {
  return Array.isArray(value) && value.every((item) => isItem(item));
}

function isPageOf<T>(
  value: unknown,
  isItem: ResponseGuard<T>,
): value is JsonObject & PaginatedResult<T> {
  return (
    isObject(value) && hasCounts(value, ['page', 'limit', 'total']) && isListOf(value.items, isItem)
  );
}

function isScanHealth(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  return (
    isObject(value) &&
    typeof value.available === 'boolean' &&
    typeof value.explanation === 'string' &&
    hasCounts(value, ['problemCount', 'occurrenceCount', 'criticalCount'])
  );
}

function isBrowserFailureList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (item) => isObject(item) && typeof item.browser === 'string' && typeof item.reason === 'string',
    )
  );
}

function isScanBrowsers(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  return (
    isObject(value) &&
    isStringList(value.detected) &&
    isStringList(value.available) &&
    isBrowserFailureList(value.unavailable) &&
    isStringList(value.executed) &&
    isBrowserFailureList(value.failed) &&
    isEmptyOr(value.current, 'string')
  );
}

function isScanPerformance(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  return (
    isObject(value) &&
    Array.isArray(value.browsers) &&
    Array.isArray(value.differences) &&
    value.browsers.every(
      (item) =>
        isObject(item) &&
        typeof item.browser === 'string' &&
        typeof item.lighthouse === 'boolean' &&
        typeof item.native === 'boolean' &&
        Array.isArray(item.routes),
    )
  );
}

function isAiUsage(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  return (
    isObject(value) &&
    hasCounts(value, ['pagesExplored', 'testsExecuted', 'findingsDiscovered']) &&
    isEmptyOr(value.currentActivity, 'string') &&
    isEmptyOr(value.stoppedReason, 'string')
  );
}

export function isScanSummary(value: unknown): value is ScanSummary {
  return (
    isObject(value) &&
    hasStrings(value, ['id', 'applicationId', 'status', 'createdAt']) &&
    hasCounts(value, ['progressPercent']) &&
    isEmptyOr(value.applicationUrl, 'string') &&
    isEmptyOr(value.currentStage, 'string') &&
    isEmptyOr(value.failureReason, 'string') &&
    isEmptyOr(value.startedAt, 'string') &&
    isEmptyOr(value.finishedAt, 'string') &&
    isEmptyOr(value.problemCount, 'number') &&
    isEmptyOr(value.estimatedRemainingSeconds, 'number') &&
    isScanHealth(value.health) &&
    (value.hasActiveScan === undefined ||
      value.hasActiveScan === null ||
      typeof value.hasActiveScan === 'boolean') &&
    isAiUsage(value.aiUsage) &&
    isScanBrowsers(value.browsers) &&
    isScanPerformance(value.performance)
  );
}

export function isPaginatedScans(value: unknown): value is PaginatedScans {
  return isPageOf(value, isScanSummary) && typeof value.hasActiveScan === 'boolean';
}

function isRecycledScan(value: unknown): value is RecycledScanSummary {
  return isObject(value) && hasStrings(value, ['deletedAt', 'purgeAfter']) && isScanSummary(value);
}

export function isRecycleBinPage(value: unknown): value is RecycleBinPage {
  return isPageOf(value, isRecycledScan) && typeof value.version === 'string';
}

export function isRecycleBinCount(value: unknown): value is RecycleBinCount {
  return isObject(value) && hasCounts(value, ['total']) && hasStrings(value, ['version']);
}

function isFindingEvidence(value: unknown): value is FindingEvidence {
  return isObject(value) && hasStrings(value, ['id', 'type', 'relativePath', 'contentType']);
}

export function isFinding(value: unknown): value is Finding {
  return (
    isObject(value) &&
    hasStrings(value, ['id', 'scanId', 'title', 'severity', 'module']) &&
    isEmptyOr(value.affectedUrl, 'string') &&
    isEmptyOr(value.description, 'string') &&
    isEmptyOr(value.expectedBehavior, 'string') &&
    isEmptyOr(value.actualBehavior, 'string') &&
    isEmptyOr(value.suggestedFix, 'string') &&
    (value.reproductionSteps === undefined || isStringList(value.reproductionSteps)) &&
    (value.affectedUrls === undefined || isStringList(value.affectedUrls)) &&
    isEmptyOr(value.occurrenceCount, 'number') &&
    (value.evidence === undefined || isListOf(value.evidence, isFindingEvidence))
  );
}

export function isFindingPage(value: unknown): value is PaginatedResult<Finding> {
  return isPageOf(value, isFinding);
}

export function isFindingFilterOptions(value: unknown): value is FindingFilterOptions {
  return isObject(value) && isStringList(value.severities);
}

export function isApplication(value: unknown): value is Application {
  return isObject(value) && hasStrings(value, ['id', 'name', 'baseUrl']);
}

export function isApplicationPage(value: unknown): value is PaginatedResult<Application> {
  return isPageOf(value, isApplication);
}

export function isOwner(value: unknown): value is Owner {
  return (
    isObject(value) &&
    hasStrings(value, ['name', 'label']) &&
    (value.publicDemo === undefined || typeof value.publicDemo === 'boolean') &&
    (value.aiScanEnabled === undefined || typeof value.aiScanEnabled === 'boolean')
  );
}
