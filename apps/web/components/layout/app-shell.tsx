import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import logo from '@/assets/prevue-logo.png';
import { KeyboardNavigation } from '@/components/layout/keyboard-navigation';
import { OwnerLabel } from '@/components/layout/owner-label';
import { RecycleBinNavLink } from '@/components/layout/recycle-bin-nav-link';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <KeyboardNavigation />
      <a
        href="#main-content"
        tabIndex={0}
        className="absolute top-2 left-2 z-50 -translate-y-[200%] rounded-md bg-background px-3 py-2 text-sm focus:translate-y-0 focus:shadow-sm focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Skip to content
      </a>
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-[var(--page-padding)] py-3 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/"
            tabIndex={0}
            prefetch
            className="flex min-w-0 items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Image
              src={logo}
              alt=""
              width={36}
              height={31}
              className="h-8 w-auto object-contain"
              priority
            />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight">Prevue</span>
              <span className="block truncate text-caption text-muted-foreground">
                Scan an application
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <RecycleBinNavLink />
            <ThemeSwitcher />
            <span className="min-w-0 max-w-[11rem] text-xs text-muted-foreground sm:max-w-none sm:text-sm">
              <OwnerLabel />
            </span>
          </div>
        </div>
      </header>
      <main
        id="main-content"
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden"
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  );
}
