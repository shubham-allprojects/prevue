'use client';

import { useRef, useState, type ComponentType, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDownIcon, DownloadIcon } from 'lucide-react';
import type { ScanExportMenuProps } from '@/components/scans/scan-export-menu';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast-manager';

function loadMenu() {
  return import('@/components/scans/scan-export-menu');
}

// Loads the code early when the button is about to be used. A failure is reported on click.
function preloadMenu() {
  loadMenu().catch(() => undefined);
}

/** Looks the same as the menu's own button and is replaced by the real menu on the first click. */
export function ScanExportButton(
  props: Omit<ScanExportMenuProps, 'children' | 'defaultOpen' | 'triggerRef'>,
) {
  const [Menu, setMenu] = useState<ComponentType<ScanExportMenuProps> | null>(null);
  const [openedByKeyboard, setOpenedByKeyboard] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  async function openMenu(event: MouseEvent) {
    const byKeyboard = event.detail === 0;
    try {
      const { ScanExportMenu } = await loadMenu();
      flushSync(() => {
        setOpenedByKeyboard(byKeyboard);
        setMenu(() => ScanExportMenu);
      });
      if (byKeyboard) {
        // A keyboard click on the menu's own button also moves focus to the first format.
        triggerRef.current?.focus();
        triggerRef.current?.click();
      }
    } catch {
      toast.add({
        title: 'Unable to open the export options',
        description: 'Check that Prevue is running and try again.',
        type: 'error',
      });
    }
  }

  const label = (
    <>
      {props.pending ? <Spinner /> : <DownloadIcon />}
      {props.pending ? 'Exporting…' : 'Export Fix Report'}
      <ChevronDownIcon />
    </>
  );

  if (Menu) {
    return (
      <Menu {...props} defaultOpen={!openedByKeyboard} triggerRef={triggerRef}>
        {label}
      </Menu>
    );
  }

  return (
    <Button
      type="button"
      className="w-full sm:w-auto"
      aria-haspopup="menu"
      aria-expanded={false}
      disabled={props.disabled || props.pending}
      onPointerEnter={preloadMenu}
      onFocus={preloadMenu}
      onClick={(event) => void openMenu(event)}
    >
      {label}
    </Button>
  );
}
