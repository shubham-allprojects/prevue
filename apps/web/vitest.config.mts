import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '') },
  },
  test: {
    environment: 'jsdom',
    include: ['{app,components,lib}/**/*.test.{ts,tsx,mjs}'],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
