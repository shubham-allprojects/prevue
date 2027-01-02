'use client';

import { useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { DialogSkeleton } from '@/components/loading/dialog-skeleton';
import { ScanStartForm } from '@/components/scans/scan-start-form';
import { normalizeScanUrl } from '@/lib/scan-url';
import { useAiScanEnabled } from '@/lib/use-ai-scan-enabled';
import { useStartScan } from '@/lib/use-start-scan';

const AiScanConfirmDialog = dynamic(
  () =>
    import('@/components/scans/ai-scan-confirm-dialog').then(
      (module) => module.AiScanConfirmDialog,
    ),
  {
    loading: () => <DialogSkeleton label="Loading AI scan confirmation" wide />,
  },
);
const AiUsageLimitDialog = dynamic(
  () =>
    import('@/components/scans/ai-usage-limit-dialog').then((module) => module.AiUsageLimitDialog),
  {
    loading: () => <DialogSkeleton label="Loading AI usage limit" wide />,
  },
);

export function ScanStartPanel() {
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [quotaOpen, setQuotaOpen] = useState(false);

  const aiScanEnabled = useAiScanEnabled();
  const scanMutation = useStartScan({
    onStarted: () => setAiConfirmOpen(false),
    onQuotaReached: () => setQuotaOpen(true),
  });

  function onUrlChange(value: string) {
    setUrlInput(value);
    if (urlError) {
      setUrlError(null);
    }
  }

  function readUrl(): string | null {
    const result = normalizeScanUrl(urlInput);
    if ('error' in result) {
      setUrlError(result.error);
      return null;
    }
    setUrlError(null);
    return result.url;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = readUrl();
    if (url) {
      scanMutation.mutate({ url, mode: 'standard' });
    }
  }

  function startAiScan() {
    if (!aiScanEnabled) {
      return;
    }
    const url = readUrl();
    if (url) {
      setAiConfirmOpen(true);
    }
  }

  return (
    <>
      <ScanStartForm
        urlInput={urlInput}
        urlError={urlError}
        error={scanMutation.error}
        pending={scanMutation.isPending}
        aiConfirmOpen={aiConfirmOpen}
        aiScanEnabled={aiScanEnabled}
        onUrlChange={onUrlChange}
        onSubmit={onSubmit}
        onAiScan={startAiScan}
      />

      {aiConfirmOpen ? (
        <AiScanConfirmDialog
          open={aiConfirmOpen}
          pending={scanMutation.isPending}
          onOpenChange={setAiConfirmOpen}
          onConfirm={() => {
            const url = readUrl();
            if (url) {
              scanMutation.mutate({ url, mode: 'ai_advanced' });
            }
          }}
        />
      ) : null}
      {quotaOpen ? <AiUsageLimitDialog open={quotaOpen} onOpenChange={setQuotaOpen} /> : null}
    </>
  );
}
