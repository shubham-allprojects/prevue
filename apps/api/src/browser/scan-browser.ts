export const SCAN_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;

export type ScanBrowser = (typeof SCAN_BROWSERS)[number];

export type BrowserRunFailure = {
  browser: ScanBrowser;
  reason: string;
};

export type ScanBrowserPlan = {
  detected: ScanBrowser[];
  available: ScanBrowser[];
  unavailable: BrowserRunFailure[];
  executed: ScanBrowser[];
  failed: BrowserRunFailure[];
  current: ScanBrowser | null;
};

export function parseScanBrowser(value: unknown): ScanBrowser {
  return value === 'firefox' || value === 'webkit' ? value : 'chromium';
}

export function isScanBrowser(value: unknown): value is ScanBrowser {
  return value === 'chromium' || value === 'firefox' || value === 'webkit';
}

export function readScanBrowser(configSnapshot: string): ScanBrowser {
  try {
    const parsed = JSON.parse(configSnapshot) as { browser?: unknown; browsers?: unknown };
    const plan = readBrowserPlan(parsed.browsers);
    if (plan?.current) {
      return plan.current;
    }
    if (plan?.available[0]) {
      return plan.available[0];
    }
    return parseScanBrowser(parsed.browser);
  } catch {
    return 'chromium';
  }
}

export function readScanBrowserPlan(configSnapshot: string): ScanBrowserPlan | null {
  try {
    const parsed = JSON.parse(configSnapshot) as { browsers?: unknown };
    return readBrowserPlan(parsed.browsers);
  } catch {
    return null;
  }
}

export function emptyBrowserPlan(): ScanBrowserPlan {
  return {
    detected: [...SCAN_BROWSERS],
    available: [],
    unavailable: [],
    executed: [],
    failed: [],
    current: null,
  };
}

export function writeBrowserPlan(configSnapshot: string, plan: ScanBrowserPlan): string {
  try {
    const parsed = JSON.parse(configSnapshot) as Record<string, unknown>;
    return JSON.stringify({
      ...parsed,
      browser: plan.current ?? plan.available[0] ?? parseScanBrowser(parsed.browser),
      browsers: plan,
    });
  } catch {
    return JSON.stringify({
      kind: 'scan',
      browser: plan.current ?? plan.available[0] ?? 'chromium',
      browsers: plan,
    });
  }
}

function readBrowserPlan(value: unknown): ScanBrowserPlan | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const plan = value as Partial<ScanBrowserPlan>;
  return {
    detected: readBrowsers(plan.detected),
    available: readBrowsers(plan.available),
    unavailable: readFailures(plan.unavailable),
    executed: readBrowsers(plan.executed),
    failed: readFailures(plan.failed),
    current: isScanBrowser(plan.current) ? plan.current : null,
  };
}

function readBrowsers(value: unknown): ScanBrowser[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isScanBrowser);
}

function readFailures(value: unknown): BrowserRunFailure[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (item === null || typeof item !== 'object') {
      return [];
    }
    const failure = item as { browser?: unknown; reason?: unknown };
    if (!isScanBrowser(failure.browser) || typeof failure.reason !== 'string') {
      return [];
    }
    return [{ browser: failure.browser, reason: failure.reason }];
  });
}
