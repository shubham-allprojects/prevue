import { chromium, type Browser } from 'playwright';
import { renderReportHtml, type HtmlScanReport } from '../src/reports/html.js';
import { renderReportPdf, withPrintStyles } from '../src/reports/pdf.js';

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
});
