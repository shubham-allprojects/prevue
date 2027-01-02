import type { Page } from 'playwright';
import { redactAndTruncate, redactSecrets } from '../security/redact.js';
import { isUnsafeLabel } from './ai-scan.safety.js';
import type { AiElement, AiNetworkEvent, AiObservation } from './ai-scan.types.js';

const MAX_ELEMENTS = 24;
const MAX_TEXT = 900;
// Collected before redaction, so that truncation cannot split a secret.
const MAX_RAW_TEXT = 8000;
const MAX_NAME = 80;
const MAX_FIELD_NAME = 40;

export async function observePage(
  page: Page,
  extras: {
    consoleErrors: string[];
    network: AiNetworkEvent[];
    lastAction: string | null;
    maxChars: number;
  },
): Promise<AiObservation> {
  const snapshot = await page.evaluate(
    ({ maxElements, maxText }) => {
      const isVisible = (element: Element): boolean => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const labelFor = (element: Element): string => {
        const html = element as HTMLElement;
        const aria = html.getAttribute('aria-label')?.trim();
        if (aria) {
          return aria;
        }
        if (
          html instanceof HTMLInputElement ||
          html instanceof HTMLTextAreaElement ||
          html instanceof HTMLSelectElement
        ) {
          const labelled = html.labels?.[0]?.textContent?.trim();
          if (labelled) {
            return labelled;
          }
          return html.getAttribute('placeholder')?.trim() || html.name || html.id || html.type;
        }
        return (html.innerText || html.textContent || html.getAttribute('title') || '')
          .replace(/\s+/g, ' ')
          .trim();
      };

      const candidates = Array.from(
        document.querySelectorAll(
          'a, button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"]',
        ),
      ).filter(isVisible);

      const elements = candidates.slice(0, maxElements).map((element, index) => {
        const html = element as HTMLElement;
        html.setAttribute('data-prevue-ai-id', `el-${index}`);
        const tag = html.tagName.toLowerCase();
        const role =
          html.getAttribute('role') ||
          (tag === 'a'
            ? 'link'
            : tag === 'button'
              ? 'button'
              : tag === 'input' || tag === 'textarea'
                ? 'textbox'
                : null);
        return {
          id: `el-${index}`,
          tag,
          role,
          name: labelFor(html).slice(0, 400),
          type: html.getAttribute('type'),
          href: html instanceof HTMLAnchorElement ? html.href : html.getAttribute('href'),
          required: html.hasAttribute('required') || html.getAttribute('aria-required') === 'true',
        };
      });

      const forms = Array.from(document.querySelectorAll('form'))
        .slice(0, 6)
        .map((form, index) => ({
          name: form.getAttribute('aria-label') || form.getAttribute('name') || `form-${index + 1}`,
          fields: Array.from(form.querySelectorAll('input, textarea, select'))
            .map((field) => labelFor(field).slice(0, 400))
            .filter((name) => name.length > 0)
            .slice(0, 8),
        }));

      return {
        url: location.href,
        title: document.title,
        headings: Array.from(document.querySelectorAll('h1, h2'))
          .map((heading) => (heading.textContent ?? '').replace(/\s+/g, ' ').trim())
          .filter((text) => text.length > 0)
          .slice(0, 8),
        visibleText: (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, maxText),
        elements,
        forms,
        dialogs: Array.from(document.querySelectorAll('[role="dialog"], dialog[open]'))
          .map((dialog) => (dialog.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80))
          .filter((text) => text.length > 0)
          .slice(0, 4),
        alerts: Array.from(document.querySelectorAll('[role="alert"], [aria-live]'))
          .map((alert) => (alert.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80))
          .filter((text) => text.length > 0)
          .slice(0, 4),
        selectedTabs: Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"]'))
          .map((tab) => (tab.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40))
          .filter((text) => text.length > 0)
          .slice(0, 6),
      };
    },
    { maxElements: MAX_ELEMENTS, maxText: MAX_RAW_TEXT },
  );

  const elements: AiElement[] = snapshot.elements.map((element) => ({
    ...element,
    name: redactAndTruncate(element.name, MAX_NAME),
    unsafe: isUnsafeLabel(element.name) || isUnsafeLabel(element.href),
  }));

  return {
    url: snapshot.url,
    title: redactSecrets(snapshot.title),
    headings: snapshot.headings.map(redactSecrets),
    visibleText: redactAndTruncate(snapshot.visibleText, Math.min(MAX_TEXT, extras.maxChars)),
    elements,
    forms: snapshot.forms.map((form) => ({
      name: redactSecrets(form.name),
      fields: form.fields.map((field) => redactAndTruncate(field, MAX_FIELD_NAME)),
    })),
    dialogs: snapshot.dialogs.map((item) => redactAndTruncate(item, 80)),
    alerts: snapshot.alerts.map((item) => redactAndTruncate(item, 80)),
    selectedTabs: snapshot.selectedTabs.map((item) => redactAndTruncate(item, 40)),
    consoleErrors: extras.consoleErrors.slice(-6),
    network: extras.network.slice(-8),
    lastAction: extras.lastAction,
  };
}

export function observationFingerprint(observation: AiObservation): string {
  return JSON.stringify({
    url: observation.url,
    title: observation.title,
    text: observation.visibleText.slice(0, 240),
    elements: observation.elements.map((element) => `${element.id}:${element.name}`),
    errors: observation.consoleErrors,
    lastAction: observation.lastAction,
  });
}
