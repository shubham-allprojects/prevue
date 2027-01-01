// Checks the JavaScript each page loads first against a budget. Needs a production build.
// Run from apps/web with: pnpm run build && pnpm run check:bundle
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = 200;
const INCREASE_KB = 10;
const INCREASE_RATIO = 0.05;
const BUILD_DIR = path.resolve(import.meta.dirname, '../.next');
const APP_DIR = path.join(BUILD_DIR, 'server/app');
const BASELINE_PATH = path.resolve(import.meta.dirname, '../bundle-baseline.json');
const saveBaseline = process.argv.includes('--save');

if (!existsSync(path.join(BUILD_DIR, 'BUILD_ID'))) {
  console.error('No production build found. Run "pnpm run build" first.');
  process.exit(1);
}

const gzipSizes = new Map();
function gzipSize(file) {
  const cached = gzipSizes.get(file);
  if (cached !== undefined) {
    return cached;
  }
  const size = gzipSync(readFileSync(path.join(BUILD_DIR, file))).length;
  gzipSizes.set(file, size);
  return size;
}

// Every route has one manifest, listing the scripts of its page and of each file wrapped around it.
function readRoutes() {
  return readdirSync(APP_DIR, { recursive: true })
    .filter((file) => file.endsWith('page_client-reference-manifest.js'))
    .flatMap((file) => {
      const context = {};
      runInNewContext(readFileSync(path.join(APP_DIR, file), 'utf8'), context);
      return Object.entries(context.__RSC_MANIFEST);
    })
    .filter(([entry]) => !entry.startsWith('/_'))
    .map(([entry, manifest]) => ({
      route: entry.replace(/\/\([^)]+\)/g, '').replace(/\/page$/, '') || '/',
      files: Object.entries(manifest.entryJSFiles)
        // These two load only when they are shown.
        .filter(([segment]) => !/\/(?:global-error|not-found)$/.test(segment))
        .flatMap(([, files]) => files),
    }));
}

const buildManifest = JSON.parse(readFileSync(path.join(BUILD_DIR, 'build-manifest.json'), 'utf8'));
const routes = readRoutes();
if (routes.length === 0) {
  console.error('No routes were found in the build, so the budget could not be checked.');
  process.exit(1);
}

const sharedKb =
  buildManifest.rootMainFiles.reduce((total, file) => total + gzipSize(file), 0) / 1024;
console.log(
  `shared           ${sharedKb.toFixed(1).padStart(6)} KB gzip  (${buildManifest.rootMainFiles.length} files)`,
);

let failed = false;
for (const { route, files } of routes.sort((left, right) =>
  left.route.localeCompare(right.route),
)) {
  const scripts = new Set([...buildManifest.rootMainFiles, ...files]);
  const sizeKb = [...scripts].reduce((total, file) => total + gzipSize(file), 0) / 1024;
  const routeKb = sizeKb - sharedKb;
  const ok = sizeKb <= BUDGET_KB;
  failed ||= !ok;
  console.log(
    `${ok ? 'ok  ' : 'OVER'} ${route.padEnd(16)} ${sizeKb.toFixed(1).padStart(6)} KB gzip  (shared ${sharedKb.toFixed(1)} + route ${routeKb.toFixed(1)}, budget ${BUDGET_KB} KB, ${scripts.size} files)`,
  );
}

const current = {
  sharedKb: Number(sharedKb.toFixed(1)),
  routes: Object.fromEntries(
    routes.map(({ route, files }) => {
      const scripts = new Set([...buildManifest.rootMainFiles, ...files]);
      const sizeKb = [...scripts].reduce((total, file) => total + gzipSize(file), 0) / 1024;
      return [route, Number(sizeKb.toFixed(1))];
    }),
  ),
};

if (existsSync(BASELINE_PATH)) {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  console.log('\nCompared with the last recorded release:');
  const rows = [
    ['shared', baseline.sharedKb, current.sharedKb],
    ...Object.keys(current.routes)
      .sort()
      .map((route) => [route, baseline.routes?.[route], current.routes[route]]),
  ];
  for (const [name, previous, next] of rows) {
    if (typeof previous !== 'number' || typeof next !== 'number') {
      console.log(`new  ${String(name).padEnd(16)} ${String(next).padStart(6)} KB gzip`);
      continue;
    }
    const delta = next - previous;
    const grewALot = delta >= INCREASE_KB || (previous > 0 && delta / previous >= INCREASE_RATIO);
    failed ||= grewALot;
    const sign = delta > 0 ? '+' : '';
    console.log(
      `${grewALot ? 'UP  ' : 'ok  '} ${String(name).padEnd(16)} ${next.toFixed(1).padStart(6)} KB gzip  (${sign}${delta.toFixed(1)} KB from ${previous.toFixed(1)})`,
    );
  }
} else {
  console.log(
    '\nNo earlier release is recorded yet. Run "pnpm check:bundle -- --save" to store this build.',
  );
}

if (saveBaseline) {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`\nSaved ${BASELINE_PATH}`);
}

if (failed) {
  console.error('\nA page is over its JavaScript budget, or a release grew enough to investigate.');
  process.exit(1);
}
