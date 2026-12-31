'use client';

import type { MouseEvent } from 'react';
import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ArrowLeftIcon, ChevronRightIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  closeFindingQuery,
  getFindingQuery,
  getLocationSearch,
  subscribeFindingQuery,
} from '@/lib/finding-query';
import { readScansListHref, scanDetailsHref } from '@/lib/navigation-context';

export type PageNavItem = {
  label: string;
  href?: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
};

const navLinkClassName =
  'inline-flex min-w-0 items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

function subscribeNoop() {
  return () => undefined;
}

export function PageBackLink({
  href,
  label,
  className,
}: {
  href: string;
  label: string;
  className?: string;
}) {
  return (
    <Link href={href} prefetch className={cn(navLinkClassName, className)} aria-label={label}>
      <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0" />
      <span>{label}</span>
    </Link>
  );
}

export function PageBreadcrumbs({
  items,
  className,
}: {
  items: PageNavItem[];
  className?: string;
}) {
  return (
    <nav aria-label="Breadcrumb" className={cn('min-w-0', className)}>
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
        {items.map((item, index) => {
          const isCurrent = index === items.length - 1;
          const clickable = Boolean(item.href) && !isCurrent;

          return (
            <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-x-1.5">
              {index > 0 ? (
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground/70"
                />
              ) : null}
              {clickable && item.href ? (
                <Link
                  href={item.href}
                  prefetch
                  onClick={item.onClick}
                  className="truncate rounded-sm text-foreground/80 underline decoration-foreground/25 underline-offset-4 outline-none transition-colors hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  className={cn(
                    'truncate',
                    isCurrent ? 'font-medium text-foreground' : 'text-muted-foreground',
                  )}
                  aria-current={isCurrent ? 'page' : undefined}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function PageNav({ items, className }: { items: PageNavItem[]; className?: string }) {
  const resolvedItems = useResolvedNavItems(items);

  if (resolvedItems.length === 0) {
    return null;
  }

  if (resolvedItems.length <= 2) {
    const parent = resolvedItems[0];
    if (!parent?.href) {
      return null;
    }

    return (
      <nav aria-label="Back" className={className}>
        <PageBackLink href={parent.href} label={`Back to ${parent.label}`} />
      </nav>
    );
  }

  return <PageBreadcrumbs items={resolvedItems} className={className} />;
}

export function scanPageNavItems(options: {
  scanId: string;
  findingOpen?: boolean;
  scansHref?: string;
  scanHref?: string;
}): PageNavItem[] {
  const scansHref = options.scansHref ?? '/';
  const scanHref = options.scanHref ?? `/scans/${options.scanId}`;

  if (options.findingOpen) {
    return [
      { label: 'Scans', href: scansHref },
      { label: 'Scan details', href: scanHref },
      { label: 'Finding details' },
    ];
  }

  return [
    { label: 'Scans', href: scansHref },
    { label: 'Scan details' },
  ];
}

export const recycleBinNavItems: PageNavItem[] = [
  { label: 'Scans', href: '/' },
  { label: 'Recycle Bin' },
];

function useResolvedNavItems(items: PageNavItem[]): PageNavItem[] {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const scansHref = useSyncExternalStore(subscribeNoop, readScansListHref, () => '/');
  const liveSearch = useSyncExternalStore(subscribeFindingQuery, getLocationSearch, () => '');
  const findingId = useSyncExternalStore(subscribeFindingQuery, getFindingQuery, () => null);
  const scanMatch = pathname.match(/^\/scans\/([^/]+)$/);
  const scanId = scanMatch?.[1];
  const search = liveSearch || (searchParams.toString() ? `?${searchParams.toString()}` : '');
  const scanHref = scanId ? scanDetailsHref(scanId, search) : null;

  return items.map((item) => {
    if (item.label === 'Scans' && item.href) {
      return { ...item, href: scansHref };
    }
    if (item.label === 'Scan details' && item.href && scanHref) {
      return {
        ...item,
        href: scanHref,
        onClick: (event) => {
          if (!findingId) {
            return;
          }
          event.preventDefault();
          closeFindingQuery();
        },
      };
    }
    return item;
  });
}
