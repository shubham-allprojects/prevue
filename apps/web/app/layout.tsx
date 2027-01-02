import type { Metadata } from 'next';
import './globals.css';
import { Geist } from 'next/font/google';
import { headers } from 'next/headers';
import { CSPProvider } from '@base-ui/react/csp-provider';
import { AppShell } from '@/components/layout/app-shell';
import { CspStyleNonce } from '@/components/layout/csp-style-nonce';
import { HydratedMark } from '@/components/layout/hydrated-mark';
import { WebVitalsRecorder } from '@/components/layout/web-vitals-recorder';
import { QueryProvider } from '@/components/providers/query-provider';
import { ThemeProvider } from '@/components/theme/theme-provider';
import { ThemeScript } from '@/components/theme/theme-script';
import { DeferredToaster } from '@/components/ui/deferred-toaster';
import { cn } from '@/lib/utils';

const geist = Geist({ subsets: ['latin'], variable: '--font-sans' });

export const metadata: Metadata = {
  title: 'Prevue',
  description: 'Scan an application URL and review detected problems.',
};

// Every page is rendered per request, because its scripts need that request's nonce.
export const instant = false;

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" className={cn('font-sans', geist.variable)} suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
      </head>
      <body>
        <CSPProvider nonce={nonce}>
          <ThemeProvider>
            <QueryProvider>
              <AppShell>{children}</AppShell>
              <CspStyleNonce />
              <HydratedMark />
              <WebVitalsRecorder />
              <DeferredToaster />
            </QueryProvider>
          </ThemeProvider>
        </CSPProvider>
      </body>
    </html>
  );
}
