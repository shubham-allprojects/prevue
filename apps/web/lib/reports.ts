export type ReportFormat = 'html' | 'json';

export async function fetchReportFile(scanId: string, format: ReportFormat) {
  try {
    const response = await fetch(`/backend/scans/${scanId}/report.${format}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      let detail = `The ${format.toUpperCase()} report could not be loaded.`;
      try {
        const body = (await response.json()) as { message?: string | string[] };
        if (Array.isArray(body.message) && body.message.length > 0) {
          detail = body.message.join(' ');
        } else if (typeof body.message === 'string' && body.message.length > 0) {
          detail = body.message;
        }
      } catch {
        // Keep the fallback message when the API does not return JSON.
      }
      throw new Error(detail);
    }
    return response;
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
      throw new Error(`The ${format.toUpperCase()} report request timed out. Try again.`);
    }
    if (error instanceof TypeError) {
      throw new Error('Unable to reach Prevue. Check that the API is running and try again.');
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error('Unable to reach Prevue. Check that the API is running and try again.');
  }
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
