import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AppModule } from '../src/app.module.js';
import { BrowserTestingService } from '../src/browser-testing/browser-testing.service.js';
import { DiscoveryService } from '../src/discovery/discovery.service.js';
import { FindingsService, type FindingResponse } from '../src/findings/findings.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const LIMITS = { maxPages: 2, maxDepth: 1, navigationTimeoutMs: 10000, executionTimeoutMs: 180000 };

const PAGE = `<!doctype html><html><head><title>Quality</title>
<style>
  .clip { width: 40px; overflow: hidden; white-space: nowrap; }
  .overlap { position: relative; height: 40px; }
  .overlap button { position: absolute; left: 0; top: 0; width: 80px; height: 32px; }
  .overlap .second { left: 20px; }
  .wide { width: 1600px; }
</style></head><body>
  <h1>Quality fixture</h1>
  <img src="/missing.png" alt="Broken hero">
  <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Healthy pixel">
  <p class="clip">This sentence is intentionally clipped by a narrow container.</p>
  <div class="overlap"><button>First overlay</button><button class="second">Second overlay</button></div>
  <div class="wide">Wide overflow block</div>
  <a href="javascript:alert(1)">Unsafe script link</a>
  <div class="spinner" role="progressbar">Loading forever</div>
  <button id="dead-tab" role="tab">Broken tab</button>
  <form id="loose" novalidate>
    <label>Email <input type="email" name="email"></label>
    <button type="submit">Send loose</button>
  </form>
  <p id="loose-out"></p>
  <form id="strict">
    <label>Email <input type="email" name="email" required></label>
    <button type="submit">Send strict</button>
  </form>
  <p id="strict-out"></p>
  <a href="/next">Next page</a>
  <button disabled>Disabled control</button>
  <script>
    fetch('https://www.google-analytics.com/g/collect').catch(() => undefined);
    console.error('Hydration failed because the initial UI does not match');
    document.getElementById('loose').addEventListener('submit', (event) => {
      event.preventDefault();
      document.getElementById('loose-out').textContent = 'Thanks, submitted';
    });
    document.getElementById('strict').addEventListener('submit', (event) => {
      event.preventDefault();
      const email = event.target.email.value;
      document.getElementById('strict-out').textContent = email.includes('@')
        ? 'Thanks, submitted'
        : 'Enter a valid email';
    });
  </script>
</body></html>`;

const NEXT = `<!doctype html><html><head><title>Next</title></head><body>
  <h1>Next page</h1>
  <a href="/">Home</a>
</body></html>`;

describe('Quality detection (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let findings: FindingResponse[];

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/next') {
        res.writeHead(200, { 'content-type': 'text/html' }).end(NEXT);
        return;
      }
      if (req.url === '/missing.png') {
        res.writeHead(404).end('missing');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    await app.init();
    const prisma = app.get(PrismaService);
    const target = await prisma.targetApplication.create({
      data: { name: 'Quality', baseUrl: origin },
    });
    const scan = await prisma.scan.create({
      data: { targetApplicationId: target.id, status: 'completed', configSnapshot: '{}' },
    });

    await app.get(DiscoveryService).execute(scan.id, `${origin}/`, LIMITS);
    await app.get(BrowserTestingService).execute(scan.id, origin, LIMITS);
    await app.get(FindingsService).execute(scan.id, LIMITS.executionTimeoutMs);
    findings = await app.get(FindingsService).findAll({ scanId: scan.id });
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((done) => server.close(done));
  });

  const titles = (): string[] => findings.map((finding) => finding.title);

  it('reports genuine layout, image, form, runtime and navigation defects', () => {
    expect(titles().some((title) => /image failed to load/i.test(title))).toBe(true);
    expect(titles().some((title) => /overflows the viewport/i.test(title))).toBe(true);
    expect(titles().some((title) => /text is clipped/i.test(title))).toBe(true);
    expect(titles().some((title) => /overlap/i.test(title))).toBe(true);
    expect(titles().some((title) => /loading indicator never finished/i.test(title))).toBe(true);
    expect(titles().some((title) => /javascript: URL/i.test(title))).toBe(true);
    expect(titles().some((title) => /hydration error/i.test(title))).toBe(true);
    expect(titles().some((title) => /accepted an invalid value/i.test(title))).toBe(true);
    expect(
      findings.some(
        (finding) =>
          finding.fingerprint.startsWith('button.interaction:') &&
          finding.actualBehavior.includes('Broken tab'),
      ),
    ).toBe(true);
  });

  it('does not report healthy images, disabled controls, or analytics noise', () => {
    const blob = findings.map((finding) => `${finding.title} ${finding.actualBehavior}`).join('\n');
    expect(blob).not.toMatch(/Healthy pixel/);
    expect(blob).not.toMatch(/Disabled control/);
    expect(blob).not.toMatch(/google-analytics/);
    expect(
      findings.some(
        (finding) =>
          /invalid value/i.test(finding.title) && /Send strict/i.test(finding.actualBehavior),
      ),
    ).toBe(false);
  });

  it('keeps evidence and reproduction steps on the new findings', () => {
    const checked = findings.filter((finding) =>
      /ui\.|runtime\.|form\.invalid_value|sec\.dom/.test(finding.fingerprint),
    );
    expect(checked.length).toBeGreaterThan(0);
    for (const finding of checked) {
      expect(finding.reproductionSteps.length).toBeGreaterThan(0);
      expect(finding.evidence.length).toBeGreaterThan(0);
    }
  });
});
