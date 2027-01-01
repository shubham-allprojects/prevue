'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { AlertDialogLayout } from '@/components/ui/alert-dialog-layout';
import { Button } from '@/components/ui/button';
import { OWNER_NAME } from '@/lib/owner';

export function AiUsageLimitDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialogLayout
        size="md"
        title="AI Usage Limit Reached"
        description="AI Advanced Scanning is temporarily unavailable because the OpenAI API credit balance or usage limit has been reached."
      >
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
          * Only the application owner ({OWNER_NAME}) can purchase credits or change billing limits.
        </p>
        <div className="mt-4 flex justify-end">
          <AlertDialog.Close render={<Button type="button" />}>Close</AlertDialog.Close>
        </div>
      </AlertDialogLayout>
    </AlertDialog.Root>
  );
}
