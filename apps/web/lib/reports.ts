import { apiDownload } from '@/lib/api';

export type ReportFormat = 'html' | 'pdf' | 'json';

export function downloadReportFile(scanId: string, format: ReportFormat): Promise<void> {
  const name = format.toUpperCase();
  return apiDownload(`/scans/${scanId}/report.${format}`, `prevue-fix-report.${format}`, {
    timeoutMs: format === 'pdf' ? 60_000 : 30_000,
    failedMessage: `The ${name} report could not be loaded.`,
    timedOutMessage: `The ${name} report request timed out. Try again.`,
  });
}
