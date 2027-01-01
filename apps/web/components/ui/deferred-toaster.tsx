'use client';

import { useEffect, useState, type ComponentType } from 'react';

export function DeferredToaster() {
  const [Toaster, setToaster] = useState<ComponentType | null>(null);

  useEffect(() => {
    let cancelled = false;

    void import('@/components/ui/toast')
      .then((module) => {
        if (!cancelled) {
          setToaster(() => module.Toaster);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  if (!Toaster) {
    return null;
  }

  return <Toaster />;
}
