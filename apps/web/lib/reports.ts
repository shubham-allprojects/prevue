export type ReportFormat = 'html' | 'json';

export async function fetchReportFile(scanId: string, format: ReportFormat) {
  const response = await fetch(`/backend/scans/${scanId}/report.${format}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`The ${format.toUpperCase()} report could not be loaded.`);
  }
  return response;
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function downloadReportFile(scanId: string, format: ReportFormat) {
  const response = await fetchReportFile(scanId, format);
  triggerDownload(await response.blob(), `prevue-fix-report.${format}`);
}
