import type { ElementRecord, Observation } from './browser-testing.types.js';

export function describeElement(element: ElementRecord): string {
  const kind = element.role ?? 'element';
  return element.name
    ? `the "${element.name}" ${kind}`
    : `the unnamed ${kind} ${element.selectorHint ?? ''}`.trim();
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0] : 'unknown error';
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
