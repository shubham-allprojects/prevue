import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AppModule } from '../src/app.module.js';
import { BrowserTestingService } from '../src/browser-testing/browser-testing.service.js';
import { CrossLayerService } from '../src/cross-layer/cross-layer.service.js';
import { DiscoveryService } from '../src/discovery/discovery.service.js';
import { FindingsService, type FindingResponse } from '../src/findings/findings.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const LIMITS = { maxPages: 1, maxDepth: 0, navigationTimeoutMs: 10000, executionTimeoutMs: 180000 };

// Each button is either healthy and must stay out of the findings, or broken and must be reported.
const PAGE = `<!doctype html><html><head><title>Accuracy</title><link rel="icon" href="data:,"></head><body>
  <header><button id="theme">Toggle theme</button></header>
  <section><button id="help">Open help</button><dialog id="dialog">Help text<form method="dialog"><button>Close help</button></form></dialog></section>
  <section><button hidden>Hidden action</button><button disabled>Disabled action</button></section>
  <section><button id="late">Slow action</button><p id="late-out"></p></section>
  <section><button id="store">Remember choice</button></section>
  <section><button id="dead">Broken action</button></section>
  <section><button id="save">Save profile</button></section>
  <section><button id="publish">Submit report</button><p id="publish-out"></p></section>
  <section><button id="load">Load people</button></section>
  <script>
    const on = (id, run) => document.getElementById(id).addEventListener('click', run);
    fetch('/api/people');
    on('theme', () => document.documentElement.classList.toggle('dark'));
    on('help', () => document.getElementById('dialog').showModal());
    on('late', () => setTimeout(() => { document.getElementById('late-out').textContent = 'Ready'; }, 1200));
    on('store', () => localStorage.setItem('choice', String(Date.now())));
    on('save', () => fetch('/api/save', { method: 'POST' }));
    on('publish', async () => {
      await fetch('/api/publish', { method: 'POST' });
      document.getElementById('publish-out').textContent = 'Submitted successfully';
    });
    on('load', () => fetch('/api/people'));
  </script>
</body></html>`;

describe('Detection accuracy (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let findings: FindingResponse[];
  let outcomes: Map<string, string>;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const json = (status: number, body: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      };
      if (req.url === '/api/people') {
        json(200, [{ name: 'Asha Verma' }]);
      } else if (req.url === '/api/save') {
        json(200, { id: 1 });
      } else if (req.url === '/api/publish') {
        json(500, { error: true });
      } else {
        res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    app = (
      await Test.createTestingModule({ imports: [AppModule] }).compile()
    ).createNestApplication();
    await app.init();
    const prisma = app.get(PrismaService);
    const target = await prisma.targetApplication.create({
      data: { name: 'Accuracy', baseUrl: origin },
    });
    const scan = await prisma.scan.create({
      data: { targetApplicationId: target.id, status: 'completed', configSnapshot: '{}' },
    });

    await app.get(DiscoveryService).execute(scan.id, `${origin}/`, LIMITS);
    await app.get(BrowserTestingService).execute(scan.id, origin, LIMITS);
    await app.get(CrossLayerService).execute(scan.id, LIMITS.executionTimeoutMs);
    await app.get(FindingsService).execute(scan.id, LIMITS.executionTimeoutMs);

    findings = await app.get(FindingsService).findAll({ scanId: scan.id });
    const elements = await prisma.discoveredElement.findMany({ where: { scanId: scan.id } });
    const results = await prisma.testResult.findMany({
      where: { scanId: scan.id, checkId: 'button.interaction' },
    });
    const names = new Map(elements.map((element) => [element.id, element.name ?? '']));
    outcomes = new Map(
      results.map((result) => [names.get(result.target) ?? result.target, result.outcome]),
    );
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((done) => server.close(done));
  });

  const reported = (name: string): string[] =>
    findings
      .filter(
        (finding) =>
          finding.actualBehavior.includes(`"${name}"`) &&
          /^(button|flow)\./.test(finding.fingerprint),
      )
      .map((finding) => finding.fingerprint.split(':')[0])
      .sort();

  it.each(['Toggle theme', 'Open help', 'Slow action', 'Remember choice'])(
    'accepts "%s" as working',
    (name) => {
      expect(outcomes.get(name)).toBe('pass');
      expect(reported(name)).toEqual([]);
    },
  );

  it.each(['Hidden action', 'Disabled action', 'Close help'])(
    'does not report unavailable "%s"',
    (name) => {
      expect(outcomes.get(name)).not.toBe('fail');
      expect(reported(name)).toEqual([]);
    },
  );

  it('still reports the real defects', () => {
    expect(reported('Broken action')).toEqual(['button.interaction']);
    expect(reported('Save profile')).toEqual(['flow.api_success_ui_unchanged']);
    expect(reported('Load people')).toEqual(['flow.api_success_ui_unchanged']);
    expect(reported('Submit report')).toEqual([
      'flow.correlated_failures',
      'flow.persistence_failed',
      'flow.ui_action_api_failed',
      'flow.ui_success_api_failed',
    ]);
  });

  it('gives every browser and flow finding an observation, steps and evidence', () => {
    const checked = findings.filter((finding) =>
      ['browser', 'cross_layer'].includes(finding.module),
    );
    expect(checked.length).toBeGreaterThan(0);
    for (const finding of checked) {
      expect(finding.actualBehavior).not.toContain('No additional recorded observation');
      expect(finding.reproductionSteps[0]).toMatch(/^Open http/);
      expect(finding.reproductionSteps.length).toBeGreaterThan(1);
      expect(finding.reproductionSteps.join(' ')).not.toContain('Review the stored evidence');
      expect(finding.evidence.length).toBeGreaterThan(0);
      expect(finding.evidence.every((item) => item.available)).toBe(true);
    }
  });
});
