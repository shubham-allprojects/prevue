import type { ElementRecord, Observation } from './browser-testing.types.js';

const SCAN_LIFECYCLE_BUTTON =
  /^(pause|resume|cancel scan|scan again|retry scan|pausing…|resuming…|cancelling…|starting…)$/i;

export function describeElement(element: ElementRecord): string {
  const kind = element.role ?? 'element';
  return element.name
    ? `the "${element.name}" ${kind}`
    : `the unnamed ${kind} ${element.selectorHint ?? ''}`.trim();
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0] : 'unknown error';
}

// Clicking these controls would pause, cancel, or restart the scan that is testing the page.
export function isScanLifecycleControl(element: ElementRecord, routeUrl: string): boolean {
  const name = (element.name ?? '').replace(/\s+/g, ' ').trim();
  if (!SCAN_LIFECYCLE_BUTTON.test(name)) {
    return false;
  }
  try {
    const path = new URL(routeUrl).pathname;
    return path === '/' || path.startsWith('/scans/') || path === '/scans';
  } catch {
    return true;
  }
}

export function listObservation(
  url: string,
  label: string,
  entries: string[],
  causes: Map<string, string | null>,
  lastStep: string,
): Observation | null {
  const shown = [...new Set(entries)].slice(0, 5);
  if (shown.length === 0) {
    return null;
  }
  const actions = new Set(
    shown.map((entry) => causes.get(entry) ?? '').filter((action) => action !== ''),
  );
  return {
    observation: `${label} on ${url}: ${shown.join('; ')}`,
    steps: [`Open ${url}`, ...actions, lastStep],
  };
}
