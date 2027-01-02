import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { getEvidenceDir } from '../src/database/storage-paths.js';
import { renderReportHtml, type HtmlScanReport } from '../src/reports/html.js';
import { withPdfEvidenceImages } from '../src/reports/pdf-evidence.js';
import { renderReportPdf, withPrintStyles } from '../src/reports/pdf.js';
import type { ScanReportResponse } from '../src/reports/report.types.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// The printable area of an A4 page with 14mm margins, in CSS pixels.
const PAGE_WIDTH = Math.floor((182 / 25.4) * 96);
const PAGE_HEIGHT = Math.floor((269 / 25.4) * 96);

describe('PDF report export (e2e)', () => {
  let browser: Browser;
  let html: string;

  beforeAll(async () => {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 5000 } });
    await page.setContent('<body style="background: linear-gradient(red, blue)">Evidence</body>');
    const screenshot = `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
    await page.close();

    html = renderReportHtml({
      applicationUrl: 'http://app.example',
      scanStatus: 'completed',
      failureReason: null,
      counts: {
        routes: 1,
        elements: 1,
        testResults: 6,
        findings: 6,
        openFindings: 6,
        introduced: 6,
        persistent: 0,
        resolved: 0,
        reopened: 0,
        regressions: 0,
        expectedChanges: 0,
      },
      findings: Array.from({ length: 6 }, (_, index) => ({
        fingerprint: `finding-${index}`,
        title: `Problem ${index}`,
        severity: 'high',
        module: 'browser',
        affectedUrl: `http://app.example/${'long-path/'.repeat(40)}`,
        actualBehavior: 'The page did not respond. '.repeat(60),
        reproductionSteps: ['Open the page', `Read ${'x'.repeat(400)}`],
        evidence: [
          {
            id: `shot-${index}`,
            type: 'screenshot',
            relativePath: 'shot',
            sha256: '',
            previewDataUri: screenshot,
          },
          { id: `console-${index}`, type: 'console', relativePath: 'console', sha256: '' },
        ],
      })),
    } as unknown as HtmlScanReport);
  });

  afterAll(async () => {
    await browser.close();
  });

  it('creates a multi-page PDF that contains the screenshots', async () => {
    const pdf = await renderReportPdf(html);
    const content = pdf.toString('latin1');
    expect(content.startsWith('%PDF-')).toBe(true);
    expect(content.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(content.match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThan(6);
    expect(content).toMatch(/\/Subtype\s*\/Image\b/);
  });

  it('keeps text and images inside the printed page without overlapping', async () => {
    const page = await browser.newPage({ viewport: { width: PAGE_WIDTH, height: PAGE_HEIGHT } });
    await page.emulateMedia({ media: 'print' });
    await page.setContent(withPrintStyles(html), { waitUntil: 'load' });
    const layout = await page.evaluate(() => {
      const blocks = Array.from(document.querySelectorAll('article > *')).map((node) =>
        node.getBoundingClientRect(),
      );
      const images = Array.from(document.images);
      return {
        contentWidth: document.documentElement.scrollWidth,
        overlaps: blocks.filter(
          (block, index) => index > 0 && block.top < blocks[index - 1]!.bottom - 1,
        ).length,
        loadedImages: images.filter((image) => image.naturalWidth > 0).length,
        tallestImage: Math.max(...images.map((image) => image.getBoundingClientRect().height)),
      };
    });
    await page.close();

    expect(layout.contentWidth).toBeLessThanOrEqual(PAGE_WIDTH);
    expect(layout.overlaps).toBe(0);
    expect(layout.loadedImages).toBe(6);
    expect(layout.tallestImage).toBeLessThan(PAGE_HEIGHT);
  });

  it('embeds page screenshots and leaves JSON snapshots as records', async () => {
    const scanId = 'pdf-evidence-scan';
    const evidenceDir = resolve(getEvidenceDir(), scanId);
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(resolve(evidenceDir, 'page-http_app.example.png'), PNG_1X1);
    writeFileSync(
      resolve(evidenceDir, 'sec-sec.headers.csp_unsafe-http_app.example.json'),
      JSON.stringify({
        checkId: 'sec.headers.csp_unsafe',
        target: 'http://app.example',
        outcome: 'fail',
      }),
    );
    writeFileSync(
      resolve(evidenceDir, 'page-http_app.example_broken.png'),
      Buffer.from('not-an-image'),
    );

    const html = renderReportHtml(
      withPdfEvidenceImages(
        {
          scanId,
          applicationUrl: 'http://app.example',
          scanStatus: 'completed',
          failureReason: null,
          findings: [
            {
              fingerprint: 'sec.headers.csp_unsafe:http://app.example',
              title: 'CSP unsafe',
              severity: 'medium',
              module: 'security',
              affectedUrl: 'http://app.example',
              affectedUrls: ['http://app.example'],
              reproductionSteps: ['Open the page'],
              evidence: [
                {
                  id: 'json-snapshot',
                  type: 'snapshot',
                  relativePath: `${scanId}/sec-sec.headers.csp_unsafe-http_app.example.json`,
                  sha256: '',
                  contentType: 'application/json',
                },
              ],
            },
            {
              fingerprint: 'page.http_error:http://app.example/broken',
              title: 'Broken page',
              severity: 'high',
              module: 'browser',
              affectedUrl: 'http://app.example/broken',
              affectedUrls: ['http://app.example/broken'],
              reproductionSteps: ['Open the broken page'],
              evidence: [
                {
                  id: 'missing-shot',
                  type: 'screenshot',
                  relativePath: `${scanId}/missing.png`,
                  sha256: '',
                  contentType: 'image/png',
                },
                {
                  id: 'invalid-shot',
                  type: 'screenshot',
                  relativePath: `${scanId}/page-http_app.example_broken.png`,
                  sha256: '',
                  contentType: 'image/png',
                },
              ],
            },
          ],
        } as unknown as ScanReportResponse,
        [
          {
            id: 'page-shot',
            type: 'screenshot',
            relativePath: `${scanId}/page-http_app.example.png`,
            sha256: '',
            contentType: 'image/png',
          },
          {
            id: 'json-snapshot',
            type: 'snapshot',
            relativePath: `${scanId}/sec-sec.headers.csp_unsafe-http_app.example.json`,
            sha256: '',
            contentType: 'application/json',
          },
        ],
      ),
    );

    expect(html).toContain('data:image/png;base64,');
    expect(html).not.toContain('Page snapshot');
    expect(html).not.toContain('Screenshot (unavailable)');
    expect(html).not.toContain('Screenshot evidence is unavailable');
    expect(html).not.toContain('data:application/json');

    const pdf = await renderReportPdf(html);
    const content = pdf.toString('latin1');
    expect(content.startsWith('%PDF-')).toBe(true);
    expect(content).toMatch(/\/Subtype\s*\/Image\b/);
  });
});
