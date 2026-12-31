'use client';

import { useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { MenuIcon } from 'lucide-react';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const mobileNavOpen = openPath === pathname;

  return (
    <div className="flex min-h-svh bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-sm"
      >
        Skip to content
      </a>
      <div className="hidden md:sticky md:top-0 md:flex md:h-svh">
        <AppSidebar />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[var(--header-height)] items-center gap-2 border-b border-border px-3 md:hidden">
          <Sheet
            open={mobileNavOpen}
            onOpenChange={(open) => setOpenPath(open ? pathname : null)}
          >
            <SheetTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="Open navigation" />}
            >
              <MenuIcon />
            </SheetTrigger>
            <SheetContent side="left" className="w-[var(--sidebar-width)] p-0" showCloseButton>
              <SheetHeader className="sr-only">
                <SheetTitle>Navigation</SheetTitle>
                <SheetDescription>Prevue application layout</SheetDescription>
              </SheetHeader>
              <AppSidebar className="w-full border-r-0" />
            </SheetContent>
          </Sheet>
          <p className="text-sm font-semibold tracking-tight">Prevue</p>
        </header>
        <main
          id="main-content"
          className="flex min-h-0 flex-1 flex-col overflow-x-hidden"
          tabIndex={-1}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
