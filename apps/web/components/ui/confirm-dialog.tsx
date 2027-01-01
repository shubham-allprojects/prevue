'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { AlertDialogLayout } from '@/components/ui/alert-dialog-layout';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep scanning',
  pending = false,
  pendingLabel = 'Working…',
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  pending?: boolean;
  pendingLabel?: string;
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
      <AlertDialogLayout size="sm" title={title} description={description}>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <AlertDialog.Close render={<Button type="button" variant="outline" disabled={pending} />}>
            {cancelLabel}
          </AlertDialog.Close>
          <Button type="button" variant="destructive" disabled={pending} onClick={onConfirm}>
            {pending ? <Spinner /> : null}
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </div>
      </AlertDialogLayout>
    </AlertDialog.Root>
  );
}
