import { House } from 'lucide-react';
import Link from 'next/link';
import { GoBackButton } from '@/components/not-found/go-back-button';
import { NotFoundIllustration } from '@/components/not-found/not-found-illustration';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const actionClass = 'h-11 min-w-40 gap-2 px-5';

// The accent is too light for text on a light background, so the light theme uses a darker mix of it.
const accentTextClass =
  'text-[color-mix(in_oklab,var(--warning),var(--foreground)_45%)] dark:text-warning';

export function NotFoundView() {
  return (
    <section
      aria-labelledby="not-found-heading"
      className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--warning),transparent_52%)] opacity-[0.08]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.18] dark:opacity-[0.28] [background-image:radial-gradient(currentColor_0.7px,transparent_0.7px)] [background-size:18px_18px] [mask-image:linear-gradient(to_bottom,transparent,black_42%,black)]"
      />

      <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-8 px-[var(--page-padding)] py-8 sm:gap-10 lg:flex-row lg:items-center lg:gap-14 lg:py-12">
        <div className="not-found-float w-full max-w-sm text-foreground sm:max-w-md lg:max-w-lg">
          <NotFoundIllustration className="h-auto w-full drop-shadow-[var(--elevation-md)]" />
        </div>

        <div className="flex w-full max-w-xl flex-col items-center text-center lg:items-start lg:text-left">
          <Badge
            variant="warning"
            className={cn('h-7 border-warning/55 px-3 tracking-wide', accentTextClass)}
          >
            Page Not Found
          </Badge>
          <h1
            id="not-found-heading"
            className="mt-4 text-3xl font-semibold tracking-tight text-balance sm:text-4xl lg:text-5xl lg:leading-tight"
          >
            <span className={accentTextClass}>404</span>
            {' - '}
            Page Not Found
          </h1>
          <p className="mt-3 max-w-lg text-sm leading-6 text-pretty text-muted-foreground sm:text-base sm:leading-7">
            The page you&apos;re looking for doesn&apos;t exist, has been moved, or is no longer
            available.
          </p>
          <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link
              href="/"
              tabIndex={0}
              className={cn(
                buttonVariants({ size: 'lg' }),
                actionClass,
                'bg-warning text-warning-foreground shadow-md hover:bg-warning/85',
              )}
            >
              <House aria-hidden="true" />
              Go to Home
            </Link>
            <GoBackButton className={actionClass} />
          </div>
        </div>
      </div>

      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-28 w-full text-warning sm:h-36"
        viewBox="0 0 1440 180"
        preserveAspectRatio="none"
      >
        <path
          d="M0 92c180 58 360 58 540 18 180-40 360-70 540-42 120 18 240 62 360 48v64H0V92Z"
          className="fill-foreground/[0.03] dark:fill-black/35"
        />
        <path
          d="M0 92c180 58 360 58 540 18 180-40 360-70 540-42 120 18 240 62 360 48"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.7"
          strokeWidth="2"
        />
        <path
          d="M0 118c200 42 390 36 560 4 190-36 360-52 540-18 120 20 230 48 340 36"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.5"
        />
      </svg>
    </section>
  );
}
