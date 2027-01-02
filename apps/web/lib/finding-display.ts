import type { Finding } from '@/lib/api-types';

const INTERNAL_ID = /\b[a-z0-9]{20,}\b/gi;
const CHECK_ID = /\b[a-z][a-z0-9]*(?:\.[a-z0-9_-]+)+\b/gi;
const HYPHEN_RULE = /\b[a-z]+(?:-[a-z0-9]+)+\b/gi;
const URL_IN_TEXT = /https?:\/\/[^\s]+|\b(?:sha256|nonce)-[A-Za-z0-9+/=]+/gi;

function humanizeCheckId(checkId: string): string {
  const last = checkId.split('.').pop() ?? checkId;
  const words = last.replaceAll('_', ' ').replaceAll('-', ' ').trim();
  if (words.length === 0) {
    return checkId;
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Keep recorded URLs intact. Replacing ids or hyphenated path parts inside them invents addresses.
function replaceOutsideUrls(text: string, replace: (value: string) => string): string {
  const urls: string[] = [];
  const masked = text.replace(URL_IN_TEXT, (url) => {
    urls.push(url);
    return `\u0000URL${urls.length - 1}\u0000`;
  });
  return replace(masked).replace(
    /\u0000URL(\d+)\u0000/g,
    (_, index: string) => urls[Number(index)] ?? '',
  );
}

export function displayFindingTitle(finding: Pick<Finding, 'title' | 'affectedUrl'>): string {
  return replaceOutsideUrls(finding.title.trim(), (title) => {
    INTERNAL_ID.lastIndex = 0;
    if (finding.affectedUrl) {
      title = title.replace(INTERNAL_ID, finding.affectedUrl);
    } else {
      title = title.replace(INTERNAL_ID, 'this page');
    }

    CHECK_ID.lastIndex = 0;
    title = title.replace(CHECK_ID, (checkId) =>
      checkId.includes('_') || checkId.split('.').length > 2 ? humanizeCheckId(checkId) : checkId,
    );
    HYPHEN_RULE.lastIndex = 0;
    title = title.replace(HYPHEN_RULE, (rule) => humanizeCheckId(rule));
    return title
      .replace(/\bfailed for\b/gi, 'on')
      .replace(/\bfailed on\b/gi, 'on')
      .replace(/\bAutomated accessibility rule\b/gi, 'Accessibility:')
      .replace(/\breported a potential issue for\b/gi, 'may have a problem on')
      .replace(/\bwas not tested for\b/gi, 'was not tested on')
      .replace(/\s+\./g, '.')
      .replace(/\s{2,}/g, ' ')
      .trim();
  });
}

export function displayFindingText(
  value: string | null | undefined,
  finding: Pick<Finding, 'affectedUrl'>,
): string {
  if (!value) {
    return '';
  }

  const withoutPaths = value
    .replace(/Screenshot stored at \S+/gi, '')
    .replace(/\S+\.png\b/gi, '')
    .replace(/\s*Recorded fact:\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return displayFindingTitle({ title: withoutPaths, affectedUrl: finding.affectedUrl });
}

export function findingSeverityLabel(severity: string) {
  return severity.charAt(0).toUpperCase() + severity.slice(1);
}

export function findingSeverityVariant(severity: string) {
  if (severity === 'critical' || severity === 'high') return 'destructive' as const;
  if (severity === 'medium') return 'warning' as const;
  if (severity === 'low') return 'info' as const;
  return 'secondary' as const;
}

export function displayScanUrl(
  applicationUrl: string | null | undefined,
  fallback = 'Scanned application',
): string {
  return applicationUrl && applicationUrl.length > 0 ? applicationUrl : fallback;
}
