import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { observePage } from '../src/ai-scan/ai-scan.observe.js';
import {
  AiScanPlanner,
  buildPlannerPrompt,
  type PlannerRequest,
} from '../src/ai-scan/ai-scan.planner.js';
import { AiScanService } from '../src/ai-scan/ai-scan.service.js';
import { AppModule } from '../src/app.module.js';
import { takeRedactedScreenshot } from '../src/browser/redacted-screenshot.js';
import { getEvidenceDir } from '../src/database/storage-paths.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const SECRET = 'hunter2-Zx81-private';

type StoredNetwork = { url: string; status: number | null; failed: boolean; blocked?: boolean };

describe('AI scan origins and redaction (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let site: Server;
  let api: Server;
  let unregistered: Server;
  let apiHits: string[] = [];
  let unregisteredHits: string[] = [];
  const originalScripted = process.env.AI_SCAN_SCRIPTED;

  beforeAll(async () => {
    process.env.AI_SCAN_SCRIPTED = '1';
    api = await listen((url, response) => {
      apiHits.push(url);
      response.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
      });
      response.end('{"items":3}');
    });
    unregistered = await listen((url, response) => {
      unregisteredHits.push(url);
      response.writeHead(200, { 'access-control-allow-origin': '*' });
      response.end('private');
    });
    site = await listen((_url, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(sitePage(originOf(api), originOf(unregistered)));
    });
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    apiHits = [];
    unregisteredHits = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    await Promise.all(
      [site, api, unregistered].map((server) => new Promise((done) => server.close(done))),
    );
    if (originalScripted === undefined) {
      delete process.env.AI_SCAN_SCRIPTED;
    } else {
      process.env.AI_SCAN_SCRIPTED = originalScripted;
    }
  });

  it('reaches the registered API, blocks other ports and stores no secrets', async () => {
    const planned: PlannerRequest[] = [];
    const plan = AiScanPlanner.prototype.plan;
    vi.spyOn(AiScanPlanner.prototype, 'plan').mockImplementation(function (
      this: AiScanPlanner,
      input,
    ) {
      planned.push(input);
      return plan.call(this, input);
    });

    const scanId = await runAiScan(originOf(api));

    expect(apiHits.length).toBeGreaterThan(0);
    expect(unregisteredHits).toEqual([]);

    expect(planned.length).toBeGreaterThan(0);
    for (const input of planned) {
      expect(buildPlannerPrompt(input)).not.toContain(SECRET);
      expect(input.observation.consoleErrors.join(' ')).not.toContain('ERR_FAILED');
    }

    // Some observations happen before the response is rendered, so one that shows it is enough.
    expect(planned.some((input) => input.observation.visibleText.includes('Items loaded: 3'))).toBe(
      true,
    );

    const findings = await prisma.finding.findMany({
      where: { scanId },
      include: { evidence: true },
    });
    expect(findings.length).toBeGreaterThan(0);
    expect(JSON.stringify(findings)).not.toContain(SECRET);
    expect(findings.flatMap((finding) => finding.evidence).every((item) => item.redacted)).toBe(
      true,
    );

    const directory = resolve(getEvidenceDir(), scanId);
    const files = readdirSync(directory).filter((name) => name.endsWith('.json'));
    const contents = files.map((name) => readFileSync(resolve(directory, name), 'utf8'));
    expect(contents.join('\n')).not.toContain(SECRET);
    const snapshotName = files.find((name) => !name.endsWith('-network.json'));
    const { network } = JSON.parse(
      readFileSync(resolve(directory, snapshotName ?? ''), 'utf8'),
    ) as {
      network: StoredNetwork[];
    };
    expect(network.find((item) => item.url.startsWith(originOf(api)))).toMatchObject({
      status: 200,
      failed: false,
    });
    expect(network.find((item) => item.url.startsWith(originOf(unregistered)))).toMatchObject({
      status: null,
      failed: false,
      blocked: true,
    });
  });

  it('keeps a separate local API blocked until it is registered', async () => {
    await runAiScan(null);
    expect(apiHits).toEqual([]);
    expect(unregisteredHits).toEqual([]);
  });

  async function runAiScan(apiBaseUrl: string | null): Promise<string> {
    const application = await prisma.targetApplication.create({
      data: {
        name: 'AI origins',
        baseUrl: `${originOf(site)}/?case=${apiBaseUrl === null ? 'none' : 'api'}`,
        apiBaseUrl,
      },
    });
    const scan = await prisma.scan.create({
      data: {
        targetApplicationId: application.id,
        status: 'running',
        configSnapshot: '{}',
        startedAt: new Date(),
      },
    });
    await app.get(AiScanService).execute(scan.id, `${originOf(site)}/`, 120_000);
    await prisma.scan.update({ where: { id: scan.id }, data: { status: 'completed' } });
    return scan.id;
  }
});

describe('Redacted screenshots (e2e)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function capture(html: string): Promise<{ image: Buffer; leftovers: number }> {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    try {
      await page.setContent(`<body style="font-family: monospace">${html}</body>`);
      const image = await takeRedactedScreenshot(page);
      return { image, leftovers: await page.locator('[data-prevue-redact]').count() };
    } finally {
      await page.close();
    }
  }

  it.each([
    ['text', (value: string) => `<p>password: ${value}</p>`],
    ['a label beside its value', (value: string) => `<dl><dt>API key</dt><dd>${value}</dd></dl>`],
    ['a sensitive field', (value: string) => `<input name="api_key" value="${value}">`],
    ['a frame', (value: string) => `<iframe srcdoc="<p>password: ${value}</p>"></iframe>`],
    [
      'a shadow root',
      (
        value: string,
      ) => `<div><template shadowrootmode="open"><p>password: ${value}</p></template></div>
        <script>for (const t of document.querySelectorAll('template')) {
          t.parentElement.attachShadow({ mode: 'open' }).append(t.content); }</script>`,
    ],
  ])('covers a secret in %s', async (_name, html) => {
    const first = await capture(html('aaaa1111bbbb2222cccc'));
    const second = await capture(html('zzzz9999yyyy8888xxxx'));
    expect(first.image.equals(second.image)).toBe(true);
    expect(first.leftovers).toBe(0);
  });

  it('leaves ordinary content visible', async () => {
    const first = await capture('<p>Order 1111 shipped</p>');
    const second = await capture('<p>Order 2222 shipped</p>');
    expect(first.image.equals(second.image)).toBe(false);
  });

  it('removes secrets from observed page text before it is shortened', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<p>${'x'.repeat(880)} password: ${SECRET}</p>`);
      const observation = await observePage(page, {
        consoleErrors: [],
        network: [],
        lastAction: null,
        maxChars: 900,
      });
      expect(observation.visibleText).not.toContain('hunter2');
    } finally {
      await page.close();
    }
  });
});

function sitePage(apiOrigin: string, blockedOrigin: string): string {
  return `<!doctype html>
<html>
  <head><title>Contact</title></head>
  <body>
    <h1>Contact us</h1>
    <p id="items">Loading</p>
    <p>password: ${SECRET}</p>
    <form id="contact">
      <label>Email <input name="email" type="text" /></label>
      <button type="submit">Send message</button>
    </form>
    <p id="result"></p>
    <script>
      console.error('Startup warning token=${SECRET}');
      fetch('${apiOrigin}/items?page=1&token=${SECRET}')
        .then((response) => response.json())
        .then((body) => { document.getElementById('items').textContent = 'Items loaded: ' + body.items; })
        .catch(() => undefined);
      fetch('${blockedOrigin}/private').catch(() => undefined);
      document.getElementById('contact').addEventListener('submit', (event) => {
        event.preventDefault();
        document.getElementById('result').textContent = 'Thanks, we received your message';
      });
    </script>
  </body>
</html>`;
}

async function listen(handle: (url: string, response: ServerResponse) => void): Promise<Server> {
  const server = createServer((request, response) => handle(request.url ?? '/', response));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return server;
}

function originOf(server: Server): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
