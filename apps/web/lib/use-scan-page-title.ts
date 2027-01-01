import { useLayoutEffect } from 'react';
import type { Finding, ScanSummary } from '@/lib/api-types';
import { displayFindingTitle, displayScanUrl } from '@/lib/finding-display';
import { formatDateTime } from '@/lib/format';
import { PAGE_TITLES } from '@/lib/page-titles';

const GENERAL_TITLES: string[] = [PAGE_TITLES.scanDetails, PAGE_TITLES.findingDetails];

export function scanPageTitle({
  scan,
  finding,
  findingOpen,
}: {
  scan: ScanSummary | undefined;
  finding: Finding | undefined;
  findingOpen: boolean;
}): string {
  if (findingOpen) {
    return finding ? `${displayFindingTitle(finding)} | Prevue` : PAGE_TITLES.findingDetails;
  }
  if (!scan?.applicationUrl) {
    return PAGE_TITLES.scanDetails;
  }
  // The same URL can be scanned many times, so the date tells the tabs apart.
  const scannedAt = formatDateTime(scan.startedAt ?? scan.createdAt);
  return `${displayScanUrl(scan.applicationUrl)} · ${scannedAt} | Prevue`;
}

// A finding opens without a page change, and the scan is usually already in the browser's cache,
// so the title is set here and the page's own metadata stays as the fallback.
export function useScanPageTitle(options: Parameters<typeof scanPageTitle>[0]) {
  const title = scanPageTitle(options);
  useLayoutEffect(() => {
    const showTitle = () => {
      document.title = title;
    };
    // Next.js can add the page's general title after this runs. Titles of other pages are left alone.
    const observer = new MutationObserver(() => {
      if (document.title !== title && GENERAL_TITLES.includes(document.title)) {
        showTitle();
      }
    });
    showTitle();
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [title]);
}
