'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { deviceFromWidth, saveVitalSample } from '@/lib/web-vitals';

let recordedDocument = false;

/** Records this visit's Core Web Vitals on this computer. Nothing is sent off the machine. */
export function WebVitalsRecorder() {
  const pathname = usePathname();

  useEffect(() => {
    const path = pathname;
    const device = deviceFromWidth(window.innerWidth);
    const clientNavigation = recordedDocument;
    recordedDocument = true;
    const routeStarted = clientNavigation ? performance.now() : 0;
    let lcpMs = 0;
    let cls = 0;
    let inpMs = 0;
    let sessionValue = 0;
    let sessionStart = 0;
    let lastShift = 0;
    let savedAt = 0;
    let paintFallback = 0;
    let flushTimer = 0;

    const observe = (
      type: string,
      read: (entry: PerformanceEntry) => void,
      extra?: PerformanceObserverInit,
    ) => {
      try {
        const observer = new PerformanceObserver((list) => list.getEntries().forEach(read));
        observer.observe({ type, buffered: true, ...extra });
        return { observer, read };
      } catch {
        return null;
      }
    };

    const observers = [
      observe('largest-contentful-paint', (entry) => {
        if (entry.startTime >= routeStarted) {
          lcpMs = entry.startTime - routeStarted;
        }
      }),
      observe('layout-shift', (entry) => {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (shift.hadRecentInput || entry.startTime < routeStarted) {
          return;
        }
        if (
          sessionValue &&
          entry.startTime - lastShift < 1000 &&
          entry.startTime - sessionStart < 5000
        ) {
          sessionValue += shift.value;
        } else {
          sessionValue = shift.value;
          sessionStart = entry.startTime;
        }
        lastShift = entry.startTime;
        cls = Math.max(cls, sessionValue);
      }),
      observe(
        'event',
        (entry) => {
          if (
            entry.startTime >= routeStarted &&
            (entry as PerformanceEntry & { interactionId: number }).interactionId > 0
          ) {
            inpMs = Math.max(inpMs, entry.duration);
          }
        },
        { durationThreshold: 16 } as PerformanceObserverInit,
      ),
    ];

    if (clientNavigation) {
      paintFallback = requestAnimationFrame(() => {
        paintFallback = requestAnimationFrame(() => {
          if (lcpMs <= 0) {
            lcpMs = performance.now() - routeStarted;
          }
        });
      });
    }

    const write = () => {
      for (const entry of observers) {
        entry?.observer.takeRecords().forEach(entry.read);
      }
      if (lcpMs <= 0) {
        return;
      }
      if (savedAt === 0) {
        savedAt = Date.now();
      }
      saveVitalSample({ path, device, lcpMs, cls, inpMs, at: savedAt });
    };

    const save = () => {
      write();
      window.clearTimeout(flushTimer);
      flushTimer = window.setTimeout(write, 100);
    };

    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        save();
      }
    };

    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);

    return () => {
      save();
      cancelAnimationFrame(paintFallback);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      window.setTimeout(() => {
        for (const entry of observers) {
          entry?.observer.disconnect();
        }
      }, 150);
    };
  }, [pathname]);

  return null;
}
