'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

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
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/20 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-md outline-none">
          <AlertDialog.Title className="text-base font-medium">Start AI Advanced Scan?</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
            AI Advanced Scan explores the running application and may use OpenAI API credits. Usage
            depends on the pages and interactions required. A fixed cost or scan count cannot be
            promised.
          </AlertDialog.Description>
          <p className="mt-3 text-xs text-muted-foreground">
            * AI usage depends on available API credits and configured usage limits. Only the
            application owner, Shubham Parab, can manage API billing and purchase credits.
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
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
