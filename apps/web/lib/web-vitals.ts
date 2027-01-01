export const WEB_VITALS_STORAGE_KEY = 'prevue-web-vitals';
export const WEB_VITALS_SUMMARY_KEY = 'prevue-web-vitals-p75';
export const WEB_VITALS_LIMITS = { lcpMs: 2500, cls: 0.1, inpMs: 200 };

const MAX_SAMPLES = 200;

export type VitalDevice = 'mobile' | 'desktop';

export type VitalSample = {
  path: string;
  device: VitalDevice;
  lcpMs: number;
  cls: number;
  inpMs: number;
  at: number;
};

export type VitalSummary = {
  path: string;
  device: VitalDevice;
  visits: number;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
};

export function percentile75(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(0.75 * sorted.length) - 1] ?? null;
}

export function deviceFromWidth(width: number): VitalDevice {
  return width < 768 ? 'mobile' : 'desktop';
}

function isSample(value: unknown): value is VitalSample {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const sample = value as Record<string, unknown>;
  return (
    typeof sample.path === 'string' &&
    (sample.device === 'mobile' || sample.device === 'desktop') &&
    typeof sample.lcpMs === 'number' &&
    typeof sample.cls === 'number' &&
    typeof sample.inpMs === 'number' &&
    typeof sample.at === 'number'
  );
}

function isSummary(value: unknown): value is VitalSummary {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const summary = value as Record<string, unknown>;
  return (
    typeof summary.path === 'string' &&
    (summary.device === 'mobile' || summary.device === 'desktop') &&
    typeof summary.visits === 'number' &&
    (summary.lcpMs === null || typeof summary.lcpMs === 'number') &&
    (summary.cls === null || typeof summary.cls === 'number') &&
    (summary.inpMs === null || typeof summary.inpMs === 'number')
  );
}

export function readVitalSamples(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): VitalSample[] {
  try {
    const raw = storage.getItem(WEB_VITALS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isSample) : [];
  } catch {
    return [];
  }
}

export function readVitalSummary(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): VitalSummary[] {
  try {
    const raw = storage.getItem(WEB_VITALS_SUMMARY_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isSummary) : [];
  } catch {
    return [];
  }
}

export function saveVitalSample(
  sample: VitalSample,
  storage: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage,
): void {
  try {
    const samples = readVitalSamples(storage);
    const last = samples.at(-1);
    if (last?.at === sample.at && last.path === sample.path && last.device === sample.device) {
      samples[samples.length - 1] = sample;
    } else {
      samples.push(sample);
    }
    const kept = samples.slice(-MAX_SAMPLES);
    storage.setItem(WEB_VITALS_STORAGE_KEY, JSON.stringify(kept));
    // Keep the 75th percentile of those visits, grouped by page and by mobile or desktop.
    storage.setItem(WEB_VITALS_SUMMARY_KEY, JSON.stringify(summarizeVitalSamples(kept)));
  } catch {
    // Ignore quota or privacy-mode storage failures. The visit itself still works.
  }
}

export function summarizeVitalSamples(samples: VitalSample[]): VitalSummary[] {
  const groups = new Map<string, VitalSample[]>();
  for (const sample of samples) {
    const key = `${sample.device} ${sample.path}`;
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }

  return [...groups.values()]
    .map((group) => ({
      path: group[0]?.path ?? '/',
      device: group[0]?.device ?? 'desktop',
      visits: group.length,
      lcpMs: percentile75(group.map((sample) => sample.lcpMs).filter((value) => value > 0)),
      cls: percentile75(group.map((sample) => sample.cls)),
      inpMs: percentile75(group.map((sample) => sample.inpMs).filter((value) => value > 0)),
    }))
    .sort(
      (left, right) =>
        left.device.localeCompare(right.device) || left.path.localeCompare(right.path),
    );
}
