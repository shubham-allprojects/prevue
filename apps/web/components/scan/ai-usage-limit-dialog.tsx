'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Button } from '@/components/ui/button';

export function AiUsageLimitDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/20 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-md outline-none">
          <AlertDialog.Title className="text-base font-medium">AI Usage Limit Reached</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
            AI Advanced Scanning is temporarily unavailable because the OpenAI API credit balance or
            usage limit has been reached.
          </AlertDialog.Description>
          <div className="mt-3 flex flex-col gap-2 text-sm">
            <a
              href="https://platform.openai.com/settings/organization/billing/overview"
              target="_blank"
              rel="noreferrer"
              className="text-primary underline-offset-4 hover:underline"
            >
              Manage Billing
            </a>
            <a
              href="https://platform.openai.com/settings/organization/limits"
              target="_blank"
              rel="noreferrer"
              className="text-primary underline-offset-4 hover:underline"
            >
              Usage Limits
            </a>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            * Only the application owner (Shubham Parab) can purchase credits or change billing
            limits.
          </p>
          <div className="mt-4 flex justify-end">
            <AlertDialog.Close render={<Button type="button" />}>Close</AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function isAiQuotaFailure(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  return /openai_quota|credit balance|usage limit has been reached|insufficient_quota/i.test(value);
}
