import type { Metadata } from 'next';
import { Suspense } from 'react';
import './globals.css';
import { Geist } from 'next/font/google';
import { AppShell } from '@/components/layout/app-shell';
import { MainContent } from '@/components/layout/main-content';
import { QueryProvider } from '@/components/providers/query-provider';
import { ThemeProvider } from '@/components/theme/theme-provider';
import { ThemeScript } from '@/components/theme/theme-script';
import { LoadingIndicator } from '@/components/ui/loading-indicator';
import { Toaster } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

const geist = Geist({ subsets: ['latin'], variable: '--font-sans' });

export const metadata: Metadata = {
  title: 'Prevue',
  description: 'Scan an application URL and review detected problems.',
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
            <Toaster>
              <AppShell>
                <Suspense
                  fallback={
                    <MainContent>
                      <LoadingIndicator label="Loading" />
                    </MainContent>
                  }
                >
                  {children}
                </Suspense>
              </AppShell>
            </Toaster>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
