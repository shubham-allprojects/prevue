import { chromium } from 'playwright';

// Added to the HTML report for paper only, so the downloaded HTML file stays as it is.
const PRINT_STYLES = `
  body { margin: 0; max-width: none; overflow-wrap: anywhere; padding: 0; }
  header { break-after: avoid; }
  h1:first-child { margin-top: 0; }
  h1, h2, h3, h4 { break-after: avoid; }
  article { box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  .finding-meta, h4 { break-after: avoid; }
  p, li { orphans: 3; widows: 3; }
  img { display: block; box-sizing: border-box; max-width: 100%; height: auto; max-height: 95mm; break-inside: avoid; page-break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; }
  tr { break-inside: avoid; }
  pre { white-space: pre-wrap; }
`;

export function withPrintStyles(html: string): string {
  return html.replace('</head>', () => `<style>${PRINT_STYLES}</style></head>`);
}

export async function renderReportPdf(html: string): Promise<Buffer> {
  // Playwright's own Ctrl+C handler would exit the API before it has shut down.
  const browser = await chromium.launch({ headless: true, handleSIGINT: false });
  try {
    // The report embeds its images and has no scripts, so it needs neither network access nor JavaScript.
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    const page = await context.newPage();
    await page.setContent(withPrintStyles(html), { waitUntil: 'load' });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '14mm', right: '14mm', bottom: '14mm', left: '14mm' },
    });
  } finally {
    await browser.close();
  }
}
