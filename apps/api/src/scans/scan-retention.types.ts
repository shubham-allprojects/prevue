import type { PaginatedResult } from '../common/pagination.js';
import type { ScanSummary } from './scan-types.js';

export type RecycledScanSummary = ScanSummary & {
  deletedAt: Date;
  purgeAfter: Date;
  restorable: boolean;
};

export type RecycleBinCount = { total: number; version: string };

export type RecycleBinPage = PaginatedResult<RecycledScanSummary> & { version: string };
