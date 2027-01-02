import type { Page } from 'playwright';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { describeElement } from './browser-testing.helpers.js';
import type {
  CheckResultDraft,
  ElementRecord,
  Observation,
  RouteEvidence,
  RouteRecord,
} from './browser-testing.types.js';

export type WidgetHost = {
  record(scanId: string, page: Page, result: CheckResultDraft): Promise<void>;
  recordCheck(
    scanId: string,
    page: Page,
    checkId: string,
    target: string,
    problem: Observation | null,
  ): Promise<void>;
  reopenRoute(
    page: Page,
    route: RouteRecord,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void>;
};

export async function verifyWidgetOutcome(
  host: WidgetHost,
  scanId: string,
  page: Page,
  route: RouteRecord,
  element: ElementRecord,
  selector: string,
  limits: DiscoveryLimits,
  evidence: RouteEvidence,
): Promise<void> {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) {
    return;
  }

  if (element.role === 'tab') {
    const selected = await locator.getAttribute('aria-selected');
    await host.recordCheck(
      scanId,
      page,
      'widget.tab',
      element.id,
      selected === 'true' || selected === null
        ? null
        : {
            observation: `${describeElement(element)} was clicked, but it did not become the selected tab.`,
            steps: [`Open ${route.url}`, `Click ${describeElement(element)}.`, 'Check aria-selected.'],
          },
    );
  }

  if (element.role === 'switch') {
    const checked =
      (await locator.getAttribute('aria-checked')) ??
      (await locator.evaluate((node) =>
        node instanceof HTMLInputElement ? String(node.checked) : null,
      ));
    await host.recordCheck(
      scanId,
      page,
      'widget.switch',
      element.id,
      checked === 'true' || checked === 'false'
        ? null
        : {
            observation: `${describeElement(element)} was clicked, but its switch state did not change.`,
            steps: [`Open ${route.url}`, `Click ${describeElement(element)}.`, 'Check aria-checked.'],
          },
    );
  }

  const popup = await locator.getAttribute('aria-haspopup');
  const controls = await locator.getAttribute('aria-controls');
  if (popup === 'dialog' || popup === 'menu' || popup === 'true' || controls) {
    await verifyPopup(host, scanId, page, route, element, locator, controls, limits, evidence);
  }
}

async function verifyPopup(
  host: WidgetHost,
  scanId: string,
  page: Page,
  route: RouteRecord,
  element: ElementRecord,
  locator: ReturnType<Page['locator']>,
  controls: string | null,
  limits: DiscoveryLimits,
  evidence: RouteEvidence,
): Promise<void> {
  const opened = await page.evaluate((id) => {
    const dialog = id
      ? document.getElementById(id)
      : document.querySelector('[role="dialog"], dialog[open], [role="menu"]');
    if (!(dialog instanceof HTMLElement)) {
      return false;
    }
    const style = window.getComputedStyle(dialog);
    const rect = dialog.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }, controls);

  if (!opened) {
    await host.recordCheck(scanId, page, 'widget.popup', element.id, {
      observation: `${describeElement(element)} should open a dialog or menu, but nothing opened.`,
      steps: [`Open ${route.url}`, `Click ${describeElement(element)}.`, 'Look for the dialog or menu.'],
    });
    return;
  }

  const focusedInside = await page.evaluate((id) => {
    const dialog = id
      ? document.getElementById(id)
      : document.querySelector('[role="dialog"], dialog[open], [role="menu"]');
    return dialog !== null && dialog.contains(document.activeElement);
  }, controls);

  await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(150);
  const stillOpen = await page.evaluate((id) => {
    const dialog = id
      ? document.getElementById(id)
      : document.querySelector('[role="dialog"], dialog[open], [role="menu"]');
    if (!(dialog instanceof HTMLElement)) {
      return false;
    }
    const style = window.getComputedStyle(dialog);
    return style.display !== 'none' && dialog.getBoundingClientRect().width > 0;
  }, controls);

  await host.recordCheck(
    scanId,
    page,
    'widget.popup',
    element.id,
    stillOpen
      ? {
          observation: `${describeElement(element)} opened a dialog or menu, but Escape did not close it.`,
          steps: [`Open ${route.url}`, `Click ${describeElement(element)}.`, 'Press Escape.'],
        }
      : null,
  );
  await host.recordCheck(
    scanId,
    page,
    'a11y.dialog_focus',
    element.id,
    focusedInside
      ? null
      : {
          observation: `${describeElement(element)} opened a dialog or menu, but focus did not move into it.`,
          steps: [`Open ${route.url}`, `Click ${describeElement(element)}.`, 'Check keyboard focus.'],
        },
  );
  await host.reopenRoute(page, route, limits, evidence);
  void locator;
}
