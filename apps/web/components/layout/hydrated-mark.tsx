'use client';

import { useEffect } from 'react';

/** Marks the document once client code is running, so a click is not lost before hydration. */
export function HydratedMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return null;
}
