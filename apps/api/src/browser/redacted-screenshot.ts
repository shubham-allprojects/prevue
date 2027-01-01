import type { Frame, Page } from 'playwright';
import { isSensitiveKey, redactSecrets } from '../security/redact.js';

const MARKER = 'data-prevue-redact';
const MASK_COLOR = '#111111';
const MAX_TEXT_LENGTH = 4000;

type PageItem = {
  index: number;
  kind: 'text' | 'field';
  text: string;
  previous: string;
  password: boolean;
  labels: string[];
};

// Takes a full-page screenshot with secrets covered. If the page cannot be inspected, all of it is covered.
export async function takeRedactedScreenshot(page: Page): Promise<Buffer> {
  const frames = page.frames();
  try {
    let inspected = true;
    for (const frame of frames) {
      try {
        await markSecrets(frame);
      } catch {
        if (!frame.isDetached()) {
          inspected = false;
        }
      }
    }
    return await page.screenshot({
      fullPage: true,
      type: 'png',
      maskColor: MASK_COLOR,
      mask: inspected
        ? page.frames().map((frame) => frame.locator(`[${MARKER}="1"]`))
        : [page.locator('html')],
    });
  } finally {
    for (const frame of frames) {
      await frame.evaluate(clearMarkers, MARKER).catch(() => undefined);
    }
  }
}

async function markSecrets(frame: Frame): Promise<void> {
  const items = await frame.evaluate(collectItems, { marker: MARKER, maxText: MAX_TEXT_LENGTH });
  const secretIndexes = items.filter(containsSecretContent).map((item) => item.index);
  await frame.evaluate(applyMarkers, { marker: MARKER, secretIndexes });
}

function containsSecretContent(item: PageItem): boolean {
  if (item.kind === 'field') {
    return (
      item.text !== '' &&
      (item.password ||
        item.labels.some((label) => isSensitiveKey(label)) ||
        redactSecrets(item.text) !== item.text)
    );
  }
  if (redactSecrets(item.text) !== item.text) {
    return true;
  }
  // A label and its value are often separate elements, for example <dt>API key</dt><dd>...</dd>.
  const previous = item.previous.replace(/\s*:\s*$/, '');
  // Plain words after a label are usually controls, such as a "Login" button after "Password".
  const looksLikeValue = !/\s/.test(item.text) && (/\d/.test(item.text) || item.text.length >= 16);
  if (previous === '' || previous.length > 60 || !looksLikeValue) {
    return false;
  }
  return [`${previous} ${item.text}`, `${previous}: ${item.text}`].some(
    (combined) =>
      redactSecrets(combined) !== combined && !redactSecrets(combined).endsWith(item.text),
  );
}

function collectItems(options: { marker: string; maxText: number }): PageItem[] {
  const items: PageItem[] = [];
  let previous = '';
  const visit = (root: Document | ShadowRoot): void => {
    for (const element of Array.from(root.querySelectorAll('*'))) {
      if (element.shadowRoot !== null) {
        visit(element.shadowRoot);
      }
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        const index = items.length;
        element.setAttribute(options.marker, `i${index}`);
        items.push({
          index,
          kind: 'field',
          text: element.value.slice(0, options.maxText),
          previous: '',
          password: element instanceof HTMLInputElement && element.type === 'password',
          labels: [element.name, element.id, element.labels?.[0]?.textContent?.trim() ?? ''],
        });
        continue;
      }
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(element.tagName)) {
        continue;
      }
      const text = Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text === '') {
        continue;
      }
      const index = items.length;
      element.setAttribute(options.marker, `i${index}`);
      items.push({ index, kind: 'text', text, previous, password: false, labels: [] });
      previous = text.slice(-80);
    }
  };
  visit(document);
  return items;
}

function applyMarkers(options: { marker: string; secretIndexes: number[] }): void {
  const secrets = new Set(options.secretIndexes.map((index) => `i${index}`));
  const visit = (root: Document | ShadowRoot): void => {
    for (const element of Array.from(root.querySelectorAll('*'))) {
      if (element.shadowRoot !== null) {
        visit(element.shadowRoot);
      }
      const value = element.getAttribute(options.marker);
      if (value === null) {
        continue;
      }
      if (secrets.has(value)) {
        element.setAttribute(options.marker, '1');
      } else {
        element.removeAttribute(options.marker);
      }
    }
  };
  visit(document);
}

function clearMarkers(marker: string): void {
  const visit = (root: Document | ShadowRoot): void => {
    for (const element of Array.from(root.querySelectorAll('*'))) {
      if (element.shadowRoot !== null) {
        visit(element.shadowRoot);
      }
      element.removeAttribute(marker);
    }
  };
  visit(document);
}
