import Image from 'next/image';
import Link from 'next/link';
import { UserIcon } from 'lucide-react';
import logo from '@/assets/prevue-logo.png';
import { SidebarNav } from '@/components/layout/sidebar-nav';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';
import { Separator } from '@/components/ui/separator';
import { cn } from 'cn';

type AppSidebarProps = {
  className?: string;
};

export function AppSidebar({ className }: AppSidebarProps) {
  return (
    <aside
      className={cn(
        'flex h-full w-[var(--sidebar-width)] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
        className,
      )}
    >
      <div className="flex items-center gap-2 px-3 py-3">
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="relative size-8 shrink-0 overflow-hidden rounded-md bg-black">
            <Image
              src={logo}
              alt=""
              width={160}
              height={32}
              className="h-8 w-auto max-w-none object-cover object-left"
              priority
            />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold tracking-tight">Prevue</span>
            <span className="block truncate text-[0.7rem] text-muted-foreground">
              Pre-QA Testing Platform
            </span>
          </span>
        </Link>
      </div>
      <SidebarNav />
      <Separator />
      <div className="space-y-3 px-3 py-3">
        <ThemeSwitcher />
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="flex size-7 items-center justify-center rounded-full bg-muted">
            <UserIcon className="size-3.5" aria-hidden="true" />
          </span>
          <span>Owner</span>
        </div>
      </div>
    </aside>
  );
}
