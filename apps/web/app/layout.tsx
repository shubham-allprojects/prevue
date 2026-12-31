import type { Metadata } from 'next';
import { Suspense } from 'react';
import './globals.css';
import { Geist } from 'next/font/google';
import { AppShell } from '@/components/layout/app-shell';
import { QueryProvider } from '@/components/providers/query-provider';
import { ThemeProvider } from '@/components/theme/theme-provider';
import { ThemeScript } from '@/components/theme/theme-script';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

const geist = Geist({ subsets: ['latin'], variable: '--font-sans' });

export const metadata: Metadata = {
  title: 'Prevue',
  description: 'Prevue Pre-QA testing platform.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={cn('font-sans', geist.variable)} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <ThemeProvider>
          <QueryProvider>
            <TooltipProvider>
              <Toaster>
                <Suspense fallback={<div className="min-h-svh bg-background" />}>
                  <AppShell>{children}</AppShell>
                </Suspense>
              </Toaster>
            </TooltipProvider>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
