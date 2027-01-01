import { describe, expect, it } from 'vitest';
import {
  deviceFromWidth,
  percentile75,
  readVitalSamples,
  readVitalSummary,
  saveVitalSample,
  summarizeVitalSamples,
  WEB_VITALS_STORAGE_KEY,
  WEB_VITALS_SUMMARY_KEY,
} from './web-vitals';

describe('web vitals summary', () => {
  it('reads the 75th percentile from the recorded visits', () => {
    expect(percentile75([])).toBeNull();
    expect(percentile75([10, 40, 20, 30])).toBe(30);
    expect(percentile75([100])).toBe(100);
  });

  it('splits mobile and desktop visits and ignores empty interaction timings', () => {
    expect(deviceFromWidth(390)).toBe('mobile');
    expect(deviceFromWidth(1280)).toBe('desktop');

    const summary = summarizeVitalSamples([
      { path: '/', device: 'desktop', lcpMs: 800, cls: 0.01, inpMs: 40, at: 1 },
      { path: '/', device: 'desktop', lcpMs: 1200, cls: 0.02, inpMs: 0, at: 2 },
      { path: '/', device: 'desktop', lcpMs: 900, cls: 0.01, inpMs: 80, at: 3 },
      { path: '/', device: 'desktop', lcpMs: 1100, cls: 0.03, inpMs: 60, at: 4 },
      { path: '/', device: 'mobile', lcpMs: 1500, cls: 0.04, inpMs: 90, at: 5 },
    ]);

    expect(summary).toEqual([
      { path: '/', device: 'desktop', visits: 4, lcpMs: 1100, cls: 0.02, inpMs: 80 },
      { path: '/', device: 'mobile', visits: 1, lcpMs: 1500, cls: 0.04, inpMs: 90 },
    ]);
  });

  it('keeps only valid stored samples', () => {
    const storage = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    };

    saveVitalSample(
      { path: '/recycle-bin', device: 'desktop', lcpMs: 700, cls: 0, inpMs: 30, at: 1 },
      fakeStorage,
    );
    fakeStorage.setItem(
      WEB_VITALS_STORAGE_KEY,
      JSON.stringify([
        { path: '/recycle-bin', device: 'desktop', lcpMs: 700, cls: 0, inpMs: 30, at: 1 },
        { path: 1 },
      ]),
    );

    expect(readVitalSamples(fakeStorage)).toEqual([
      { path: '/recycle-bin', device: 'desktop', lcpMs: 700, cls: 0, inpMs: 30, at: 1 },
    ]);
  });

  it('stores the 75th percentile of real visits by page and device', () => {
    const storage = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    };

    const visits = [
      { path: '/', device: 'desktop' as const, lcpMs: 800, cls: 0.01, inpMs: 40, at: 1 },
      { path: '/', device: 'desktop' as const, lcpMs: 1200, cls: 0.02, inpMs: 0, at: 2 },
      { path: '/', device: 'desktop' as const, lcpMs: 900, cls: 0.01, inpMs: 80, at: 3 },
      { path: '/', device: 'desktop' as const, lcpMs: 1100, cls: 0.03, inpMs: 60, at: 4 },
      { path: '/', device: 'mobile' as const, lcpMs: 1500, cls: 0.04, inpMs: 90, at: 5 },
    ];
    for (const visit of visits) {
      saveVitalSample(visit, fakeStorage);
    }

    expect(readVitalSummary(fakeStorage)).toEqual([
      { path: '/', device: 'desktop', visits: 4, lcpMs: 1100, cls: 0.02, inpMs: 80 },
      { path: '/', device: 'mobile', visits: 1, lcpMs: 1500, cls: 0.04, inpMs: 90 },
    ]);
    expect(storage.get(WEB_VITALS_SUMMARY_KEY)).toBeTruthy();
  });
});
