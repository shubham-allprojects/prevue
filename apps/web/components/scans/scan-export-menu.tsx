'use client';

import type { ReactNode, Ref } from 'react';
import { FileBracesIcon, FileCodeIcon, FileTextIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ReportFormat } from '@/lib/reports';

export type ScanExportMenuProps = {
  disabled: boolean;
  pending: boolean;
  onExport: (format: ReportFormat) => void;
  defaultOpen: boolean;
  triggerRef: Ref<HTMLButtonElement>;
  children: ReactNode;
};

// Loaded by ScanExportButton on its first use.
export function ScanExportMenu({
  disabled,
  pending,
  onExport,
  defaultOpen,
  triggerRef,
  children,
}: ScanExportMenuProps) {
  return (
    <DropdownMenu modal={false} defaultOpen={defaultOpen}>
      <DropdownMenuTrigger
        ref={triggerRef}
        disabled={disabled || pending}
        render={<Button className="w-full sm:w-auto" />}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onClick={() => onExport('html')}>
          <FileCodeIcon />
          Export as HTML
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onExport('pdf')}>
          <FileTextIcon />
          Export as PDF
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onExport('json')}>
          <FileBracesIcon />
          Export as JSON
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
