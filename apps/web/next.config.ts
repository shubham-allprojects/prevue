import type { NextConfig } from 'next';
import { withCn } from 'cn/next';

const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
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
