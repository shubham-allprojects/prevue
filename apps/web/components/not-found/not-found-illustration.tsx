import { cn } from '@/lib/utils';

// The window stays dark in both themes. --nf-ink is its darkest shade and --nf-light its lightest.
export function NotFoundIllustration({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 460 380"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn(
        '[--nf-ink:var(--primary)] [--nf-light:var(--primary-foreground)] dark:[--nf-ink:var(--background)] dark:[--nf-light:var(--foreground)]',
        className,
      )}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id="nf-window"
          x1="86"
          y1="72"
          x2="318"
          y2="292"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 10%)" />
          <stop offset="1" stopColor="var(--nf-ink)" />
        </linearGradient>
        <linearGradient id="nf-bar" x1="78" y1="78" x2="78" y2="112" gradientUnits="userSpaceOnUse">
          <stop stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 14%)" />
          <stop offset="1" stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 6%)" />
        </linearGradient>
        <linearGradient
          id="nf-glass"
          x1="268"
          y1="168"
          x2="356"
          y2="268"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 18%)" />
          <stop offset="1" stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 4%)" />
        </linearGradient>
        <linearGradient
          id="nf-handle"
          x1="348"
          y1="258"
          x2="392"
          y2="322"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 20%)" />
          <stop offset="1" stopColor="color-mix(in oklab, var(--nf-ink), var(--nf-light) 4%)" />
        </linearGradient>
        <linearGradient
          id="nf-rim"
          x1="92"
          y1="268"
          x2="250"
          y2="268"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="var(--warning)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--warning)" stopOpacity="0" />
        </linearGradient>
        <radialGradient
          id="nf-glow"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(210 318) rotate(90) scale(46 128)"
        >
          <stop stopColor="var(--warning)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--warning)" stopOpacity="0" />
        </radialGradient>
        <filter id="nf-soft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="8" />
        </filter>
      </defs>

      <ellipse cx="214" cy="322" rx="132" ry="28" fill="url(#nf-glow)" />

      <g transform="rotate(-11 168 118)" opacity="0.55">
        <rect
          x="58"
          y="42"
          width="236"
          height="176"
          rx="18"
          stroke="currentColor"
          strokeOpacity="0.42"
          strokeWidth="1.75"
          strokeDasharray="8 8"
        />
      </g>

      <rect
        x="78"
        y="86"
        width="248"
        height="196"
        rx="20"
        fill="var(--nf-ink)"
        opacity="0.55"
        filter="url(#nf-soft)"
      />
      <rect
        x="74"
        y="74"
        width="248"
        height="196"
        rx="20"
        fill="url(#nf-window)"
        stroke="color-mix(in oklab, var(--nf-ink), var(--nf-light) 18%)"
        strokeWidth="1.5"
      />
      <path d="M74 94c0-11 9-20 20-20h208c11 0 20 9 20 20v18H74V94Z" fill="url(#nf-bar)" />
      <circle cx="96" cy="93" r="5.5" fill="var(--destructive)" />
      <circle cx="114" cy="93" r="5.5" fill="var(--warning)" />
      <circle cx="132" cy="93" r="5.5" fill="var(--success)" />

      <text
        x="108"
        y="186"
        fill="var(--warning)"
        fontFamily="var(--font-sans), ui-sans-serif, system-ui, sans-serif"
        fontSize="64"
        fontWeight="700"
        letterSpacing="-1.5"
      >
        404
      </text>
      <rect
        x="108"
        y="208"
        width="132"
        height="10"
        rx="5"
        fill="color-mix(in oklab, var(--nf-ink), var(--nf-light) 18%)"
      />
      <rect
        x="108"
        y="228"
        width="96"
        height="10"
        rx="5"
        fill="color-mix(in oklab, var(--nf-ink), var(--nf-light) 12%)"
      />

      <path
        d="M86 250c18 16 86 22 148 10"
        stroke="url(#nf-rim)"
        strokeWidth="3"
        strokeLinecap="round"
      />

      <g>
        <circle
          cx="312"
          cy="214"
          r="52"
          fill="var(--nf-ink)"
          stroke="color-mix(in oklab, var(--nf-ink), var(--nf-light) 82%)"
          strokeWidth="7"
        />
        <circle cx="312" cy="214" r="44" fill="url(#nf-glass)" />
        <circle
          cx="312"
          cy="214"
          r="44"
          stroke="var(--warning)"
          strokeOpacity="0.35"
          strokeWidth="2"
        />
        <rect x="307" y="188" width="10" height="30" rx="5" fill="var(--warning)" />
        <circle cx="312" cy="230" r="5.5" fill="var(--warning)" />
        <rect
          x="346"
          y="252"
          width="18"
          height="62"
          rx="9"
          transform="rotate(-38 355 283)"
          fill="url(#nf-handle)"
          stroke="color-mix(in oklab, var(--nf-ink), var(--nf-light) 24%)"
        />
      </g>

      <g stroke="var(--warning)" strokeWidth="3.5" strokeLinecap="round">
        <path d="M368 176l16-10" />
        <path d="M376 196l18-2" />
        <path d="M368 214l14 10" />
      </g>
    </svg>
  );
}
