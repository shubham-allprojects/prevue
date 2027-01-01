import type { NextConfig } from 'next';
import { withCn } from 'cn/next';

const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101';

// proxy.ts adds the Content-Security-Policy, which needs a new nonce for every request.
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // 'no-referrer' would make browsers send "Origin: null", which proxy.ts refuses.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value:
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), midi=(), display-capture=()',
  },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // The development badge sits on top of mobile controls and blocks E2E clicks.
  ...(process.env.PREVUE_E2E === '1' ? { devIndicators: false } : {}),
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async redirects() {
    return [
      { source: '/applications', destination: '/', permanent: false },
      { source: '/applications/:id', destination: '/', permanent: false },
      { source: '/scans', destination: '/', permanent: false },
      { source: '/scans/new', destination: '/', permanent: false },
      { source: '/reports', destination: '/', permanent: false },
      { source: '/findings', destination: '/', permanent: false },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/backend/:path*',
        destination: `${apiOrigin}/:path*`,
      },
    ];
  },
};

export default withCn(nextConfig, {
  content: ['{app,components,lib}/**/*.{ts,tsx}'],
  out: 'lib/cn-tables.ts',
});
