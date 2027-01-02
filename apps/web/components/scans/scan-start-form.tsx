'use client';

import type { FormEvent } from 'react';
import { SparklesIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { OWNER_NAME } from '@/lib/owner';
import { AI_SCAN_DISABLED_MESSAGE } from '@/lib/public-demo';
import { Tooltip } from '@/components/ui/tooltip';

function friendlyScanError(message: string) {
  const cleaned = message.replace(/^baseUrl:\s*/i, '');
  if (/private or reserved|hostname is not allowed|must not include credentials/i.test(cleaned)) {
    return cleaned;
  }
  if (/url/i.test(cleaned)) {
    return 'Enter a valid URL, such as https://example.com.';
  }
  return cleaned;
}

export function ScanStartForm({
  urlInput,
  urlError,
  error,
  pending,
  aiConfirmOpen,
  aiScanEnabled,
  onUrlChange,
  onSubmit,
  onAiScan,
}: {
  urlInput: string;
  urlError: string | null;
  error: Error | null;
  pending: boolean;
  aiConfirmOpen: boolean;
  aiScanEnabled: boolean;
  onUrlChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onAiScan: () => void;
}) {
  return (
    <form className="space-y-3" onSubmit={onSubmit} noValidate>
      <label className="block space-y-2">
        <span className="text-sm font-medium">Application URL</span>
        <Input
          value={urlInput}
          onChange={(event) => onUrlChange(event.target.value)}
          placeholder="https://example.com"
          inputMode="url"
          autoComplete="url"
          aria-invalid={urlError ? true : undefined}
          aria-describedby={urlError ? 'scan-url-error' : undefined}
          className="h-11 text-base"
          disabled={pending}
        />
      </label>
      {urlError ? (
        <p id="scan-url-error" className="text-sm text-destructive" role="alert">
          {urlError}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {friendlyScanError(errorMessage(error, 'The scan could not be started.'))}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 sm:items-stretch">
        <article className="flex h-full flex-col rounded-xl border border-border bg-surface p-4">
          <div className="flex min-h-6 items-center gap-2">
            <h2 className="text-sm font-medium">Standard Scan</h2>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Runs Prevue&apos;s existing automated checks without using AI.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">Does not consume AI credits.</p>
          <div className="mt-auto pt-4">
            <Button type="submit" size="lg" className="h-11 w-full" disabled={pending}>
              {pending && !aiConfirmOpen ? <Spinner /> : null}
              {pending && !aiConfirmOpen ? 'Starting scan…' : 'Standard Scan'}
            </Button>
          </div>
        </article>
        {aiScanEnabled ? (
          <article className="flex h-full flex-col rounded-xl border border-primary/30 bg-surface p-4">
            <AiScanCardBody
              pending={pending}
              aiConfirmOpen={aiConfirmOpen}
              enabled
              onAiScan={onAiScan}
            />
          </article>
        ) : (
          <Tooltip content={AI_SCAN_DISABLED_MESSAGE}>
            <article className="flex h-full w-full flex-col rounded-xl border border-primary/30 bg-surface p-4">
              <AiScanCardBody pending={pending} aiConfirmOpen={aiConfirmOpen} enabled={false} />
            </article>
          </Tooltip>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        * AI usage depends on available API credits and configured usage limits. Only the
        application owner, {OWNER_NAME}, can manage API billing and purchase credits.
      </p>
    </form>
  );
}

function AiScanCardBody({
  pending,
  aiConfirmOpen,
  enabled,
  onAiScan,
}: {
  pending: boolean;
  aiConfirmOpen: boolean;
  enabled: boolean;
  onAiScan?: () => void;
}) {
  return (
    <>
      <div className="flex min-h-6 items-center gap-2">
        <SparklesIcon className="size-4 text-primary" />
        <h2 className="text-sm font-medium">AI Advanced Scan</h2>
        <Badge variant="outline">AI</Badge>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Includes Standard Scan checks, running them first if needed, then uses AI to look for more
        issues.
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        OpenAI API usage may incur costs. Usage depends on available credits and configured limits.
      </p>
      <div className="mt-auto pt-4">
        {enabled ? (
          <Button
            type="button"
            size="lg"
            className="h-11 w-full"
            disabled={pending}
            onClick={onAiScan}
          >
            {pending && aiConfirmOpen ? <Spinner /> : null}
            {pending && aiConfirmOpen ? 'Starting scan…' : 'AI Advanced Scan'}
          </Button>
        ) : (
          <Button type="button" size="lg" className="h-11 w-full" disabled aria-disabled="true">
            AI Advanced Scan
          </Button>
        )}
      </div>
    </>
  );
}
