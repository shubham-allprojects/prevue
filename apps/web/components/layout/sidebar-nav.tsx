'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AppWindowIcon,
  BugIcon,
  FileTextIcon,
  LayoutDashboardIcon,
  ScanSearchIcon,
} from 'lucide-react';
import { cn } from 'cn';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboardIcon },
  { href: '/applications', label: 'Applications', icon: AppWindowIcon },
  { href: '/scans', label: 'Scans', icon: ScanSearchIcon },
  { href: '/findings', label: 'Findings', icon: BugIcon },
  { href: '/reports', label: 'Reports', icon: FileTextIcon },
] as const;

function isActivePath(pathname: string, href: string): boolean {
  if (href === '/') {
    return pathname === '/';
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Primary" className="flex flex-1 flex-col gap-1 px-2 py-3">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isActivePath(pathname, item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
              active
                ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                : 'text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-foreground',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
