import { House } from 'lucide-react';
import Link from 'next/link';
import { GoBackButton } from '@/components/not-found/go-back-button';
import { NotFoundIllustration } from '@/components/not-found/not-found-illustration';

const primaryActionClass =
  'inline-flex h-11 min-w-40 items-center justify-center gap-2 rounded-lg bg-[#ff7a18] px-5 text-sm font-medium text-[#1a1208] shadow-[0_10px_28px_rgba(255,122,24,0.28)] outline-none transition-colors hover:bg-[#ff8c38] focus-visible:ring-3 focus-visible:ring-[#ff7a18]/55 [&_svg]:size-4';

const secondaryActionClass =
  'inline-flex h-11 min-w-40 items-center justify-center gap-2 rounded-lg border border-foreground/20 bg-surface px-5 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4';

export function NotFoundView() {
  return (
    <section
      aria-labelledby="not-found-heading"
      className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,122,24,0.08),transparent_52%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.18] dark:opacity-[0.28] [background-image:radial-gradient(currentColor_0.7px,transparent_0.7px)] [background-size:18px_18px] [mask-image:linear-gradient(to_bottom,transparent,black_42%,black)]"
      />

      <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-8 px-[var(--page-padding)] py-8 sm:gap-10 lg:flex-row lg:items-center lg:gap-14 lg:py-12">
        <div className="not-found-float w-full max-w-[24rem] text-foreground sm:max-w-[28rem] lg:max-w-[32rem]">
          <NotFoundIllustration className="h-auto w-full drop-shadow-[0_24px_40px_rgba(0,0,0,0.28)]" />
        </div>

        <div className="flex w-full max-w-xl flex-col items-center text-center lg:items-start lg:text-left">
          <p className="inline-flex h-7 items-center rounded-full border border-[#ff7a18]/55 bg-[#ff7a18]/10 px-3 text-xs font-medium tracking-wide text-[#ff7a18]">
            Page Not Found
          </p>
          <h1
            id="not-found-heading"
            className="mt-4 text-3xl font-semibold tracking-tight text-balance sm:text-4xl lg:text-5xl lg:leading-tight"
          >
            <span className="text-[#ff7a18]">404</span>
            {' - '}
            Page Not Found
          </h1>
          <p className="mt-3 max-w-lg text-sm leading-6 text-pretty text-muted-foreground sm:text-base sm:leading-7">
            The page you&apos;re looking for doesn&apos;t exist, has been moved, or is no longer
            available.
          </p>
          <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link href="/" className={primaryActionClass}>
              <House aria-hidden="true" />
              Go to Home
            </Link>
            <GoBackButton className={secondaryActionClass} />
          </div>
        </div>
      </div>

      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-28 w-full text-[#ff7a18] sm:h-36"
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
