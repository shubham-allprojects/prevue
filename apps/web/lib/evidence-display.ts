import type { FindingEvidence } from '@/lib/api-types';

export function fileNameFromPath(relativePath: string): string {
  const parts = relativePath.replaceAll('\\', '/').split('/');
  return parts[parts.length - 1] || relativePath;
}

export function formatBytes(byteSize: number): string {
  if (!Number.isFinite(byteSize) || byteSize < 0) {
    return '—';
  }
  if (byteSize < 1024) {
    return `${byteSize} B`;
  }
  if (byteSize < 1024 * 1024) {
    return `${(byteSize / 1024).toFixed(byteSize < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
}

export function typeLabel(type: string) {
  if (type === 'screenshot') return 'Screenshot';
  if (type === 'console') return 'Console';
  if (type === 'network') return 'Network';
  if (type === 'snapshot') return 'Snapshot';
  if (type === 'api_exchange') return 'API exchange';
  if (type === 'correlation') return 'Correlation';
  return type;
}

export function formatContentType(contentType: string): string {
  if (contentType === 'image/png') return 'PNG';
  if (contentType === 'image/jpeg') return 'JPEG';
  if (contentType === 'image/webp') return 'WEBP';
  if (contentType === 'application/json') return 'JSON';
  return contentType;
}

export function evidenceFilePath(
  findingId: string,
  evidence: FindingEvidence,
  download = false,
): string {
  const base = evidence.fileUrl ?? `/findings/${findingId}/evidence/${evidence.id}/file`;
  return download ? `${base}?download=1` : base;
}
