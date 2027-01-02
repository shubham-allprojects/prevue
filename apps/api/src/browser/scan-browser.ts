export const SCAN_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;

export type ScanBrowser = (typeof SCAN_BROWSERS)[number];

export function parseScanBrowser(value: unknown): ScanBrowser {
  return value === 'firefox' || value === 'webkit' ? value : 'chromium';
}

export function readScanBrowser(configSnapshot: string): ScanBrowser {
  try {
    const parsed = JSON.parse(configSnapshot) as { browser?: unknown };
    return parseScanBrowser(parsed.browser);
  } catch {
    return 'chromium';
  }
}
