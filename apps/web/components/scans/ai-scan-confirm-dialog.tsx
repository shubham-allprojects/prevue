'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { AlertDialogLayout } from '@/components/ui/alert-dialog-layout';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { OWNER_NAME } from '@/lib/owner';

export function AiScanConfirmDialog({
  open,
  pending,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (pending) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <AlertDialogLayout
        size="md"
        title="Start AI Advanced Scan?"
        description="AI Advanced Scan explores the running application and may use OpenAI API credits. Usage depends on the pages and interactions required. A fixed cost or scan count cannot be promised."
      >
        <p className="mt-3 text-xs text-muted-foreground">
          * AI usage depends on available API credits and configured usage limits. Only the
          application owner, {OWNER_NAME}, can manage API billing and purchase credits.
        </p>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <AlertDialog.Close render={<Button type="button" variant="outline" disabled={pending} />}>
            Cancel
          </AlertDialog.Close>
          <Button type="button" disabled={pending} onClick={onConfirm}>
            {pending ? <Spinner /> : null}
            {pending ? 'Starting…' : 'Start AI Advanced Scan'}
          </Button>
        </div>
      </AlertDialogLayout>
    </AlertDialog.Root>
  );
}
