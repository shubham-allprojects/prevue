import type { ReactNode } from 'react';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { alertDialogWidthClassName } from '@/components/ui/alert-dialog-width';
import { cn } from '@/lib/utils';

/** The backdrop, panel, title and description shared by alert dialogs. Use it inside AlertDialog.Root. */
export function AlertDialogLayout({
  size,
  title,
  description,
  children,
}: {
  size: keyof typeof alertDialogWidthClassName;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-overlay transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <AlertDialog.Popup
        className={cn(
          'fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-md outline-none',
          alertDialogWidthClassName[size],
        )}
      >
        <AlertDialog.Title className="text-base font-medium">{title}</AlertDialog.Title>
        <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
          {description}
        </AlertDialog.Description>
        {children}
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  );
}
