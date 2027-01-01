import type { Dialog, Page } from 'playwright';

const AMBIENT_MS = 300;
const SETTLE_MS = 200;
const RESPONSE_TIMEOUT_MS = 2000;
const POLL_MS = 100;
const DOCUMENT_REPLACED = /context was destroyed|cannot find context|frame was detached|navigat/i;

export type InteractionEffects = {
  // What differs on the page, or was opened, once the action has settled.
  changes: string[];
  // Activity that left nothing behind, such as a spinner that came and went.
  activity: string[];
  // A canvas can change without the page structure showing it.
  hasCanvas: boolean;
};

type PageEffects = InteractionEffects & { found: boolean };

// Runs an action and reports what it did. Anything the page was already doing by itself is ignored.
export async function observeInteraction(
  page: Page,
  action: () => Promise<void>,
): Promise<InteractionEffects> {
  const opened = new Set<string>();
  const onDialog = (dialog: Dialog): void => {
    opened.add(`a ${dialog.type()} dialog opened`);
    void dialog.dismiss().catch(() => undefined);
  };
  const onPopup = (popup: Page): void => {
    opened.add('a new window opened');
    void popup.close().catch(() => undefined);
  };
  const onDownload = (): void => void opened.add('a download started');
  page.on('dialog', onDialog);
  page.on('popup', onPopup);
  page.on('download', onDownload);

  try {
    const beforeUrl = page.url();
    await page.evaluate(installProbe);
    await page.waitForTimeout(AMBIENT_MS);
    await page.evaluate(beginAction);
    await action();
    await page
      .waitForLoadState('networkidle', { timeout: RESPONSE_TIMEOUT_MS })
      .catch(() => undefined);
    await page.waitForTimeout(SETTLE_MS);

    const deadline = Date.now() + RESPONSE_TIMEOUT_MS;
    for (;;) {
      const effects = await readEffects(page);
      const changes = new Set([...opened, ...effects.changes]);
      if (page.url() !== beforeUrl) {
        changes.add(`the address changed to ${page.url()}`);
      } else if (!effects.found) {
        changes.add('the page reloaded');
      }
      if (changes.size > 0 || effects.activity.length > 0 || Date.now() >= deadline) {
        return {
          changes: [...changes].slice(0, 10),
          activity: effects.activity,
          hasCanvas: effects.hasCanvas,
        };
      }
      await page.waitForTimeout(POLL_MS);
    }
  } finally {
    page.off('dialog', onDialog);
    page.off('popup', onPopup);
    page.off('download', onDownload);
    await page.evaluate(removeProbe).catch(() => undefined);
  }
}

async function readEffects(page: Page): Promise<PageEffects> {
  try {
    return await page.evaluate(readProbe);
  } catch (error) {
    if (error instanceof Error && !page.isClosed() && DOCUMENT_REPLACED.test(error.message)) {
      return { found: false, changes: [], activity: [], hasCanvas: false };
    }
    throw error;
  }
}

type Probe = {
  begin: () => void;
  read: () => InteractionEffects;
  remove: () => void;
};

type ProbeWindow = Window & { __prevueProbe?: Probe };

function beginAction(): void {
  (window as ProbeWindow).__prevueProbe?.begin();
}

function readProbe(): PageEffects {
  const probe = (window as ProbeWindow).__prevueProbe;
  return probe === undefined
    ? { found: false, changes: [], activity: [], hasCanvas: false }
    : { found: true, ...probe.read() };
}

function removeProbe(): void {
  (window as ProbeWindow).__prevueProbe?.remove();
  delete (window as ProbeWindow).__prevueProbe;
}

// Runs in the page, so it cannot use anything from this module.
function installProbe(): void {
  let acting = false;
  const ambient = new Map<Node, Set<string>>();
  const ambientEvents = new Set<string>();
  const activity = new Set<string>();
  const changes = new Set<string>();
  const attributes = new Map<Element, Map<string, string | null>>();
  const texts = new Map<Node, string | null>();
  const added = new Set<Node>();
  const removed = new Set<Node>();
  const undo: Array<() => void> = [];

  const label = (node: Node): string => {
    const element = node instanceof Element ? node : node.parentElement;
    return element === null ? 'the page' : `<${element.tagName.toLowerCase()}>`;
  };

  // Focus, hover and ripple markers come from the press itself, even on a button that does nothing.
  const isPressEffect = (record: MutationRecord): boolean =>
    /^data-(focus|hover|press)/.test(record.attributeName ?? '') ||
    (record.type === 'childList' &&
      [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].every(
        (node) => node instanceof Element && /ripple/i.test(node.getAttribute('class') ?? ''),
      ));

  // What a user would see in a node. Scripts, styles and comments show nothing.
  const visibleContent = (node: Node): string => {
    if (node instanceof Element) {
      return node.matches('script, style, link, meta') ? '' : node.outerHTML;
    }
    return node instanceof Text ? (node.nodeValue ?? '').trim() : '';
  };

  const handle = (records: MutationRecord[]): void => {
    for (const record of records) {
      if (isPressEffect(record)) {
        continue;
      }
      const key = `${record.type}:${record.attributeName ?? ''}`;
      if (!acting) {
        const keys = ambient.get(record.target) ?? new Set<string>();
        keys.add(key);
        ambient.set(record.target, keys);
        continue;
      }
      if (ambient.get(record.target)?.has(key)) {
        continue;
      }
      activity.add(`${label(record.target)} was updated`);
      if (
        record.type === 'attributes' &&
        record.target instanceof Element &&
        record.attributeName !== null
      ) {
        const values = attributes.get(record.target) ?? new Map<string, string | null>();
        if (!values.has(record.attributeName)) {
          values.set(record.attributeName, record.oldValue);
        }
        attributes.set(record.target, values);
      } else if (record.type === 'characterData' && !texts.has(record.target)) {
        texts.set(record.target, record.oldValue);
      }
      for (const node of Array.from(record.addedNodes)) {
        // A short message counts as a response even when it is gone before the page is read.
        const text = (node.textContent ?? '').trim();
        if (
          visibleContent(node) !== '' &&
          /\b(saved|success|successfully|done|copied|updated|added|created|sent|error|failed)\b/i.test(
            text,
          )
        ) {
          changes.add('a message was shown');
        }
        if (!removed.delete(node)) {
          added.add(node);
        }
      }
      for (const node of Array.from(record.removedNodes)) {
        if (!added.delete(node)) {
          removed.add(node);
        }
      }
    }
  };

  const observer = new MutationObserver(handle);
  const observe = (root: Document | ShadowRoot): void => {
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      characterData: true,
      characterDataOldValue: true,
    });
    for (const element of Array.from(root.querySelectorAll('*'))) {
      if (element.shadowRoot !== null) {
        observe(element.shadowRoot);
      }
    }
  };
  observe(document);

  const events: Record<string, string> = {
    invalid: 'form validation ran',
    submit: 'a form was submitted',
    toggle: 'a panel was toggled',
    play: 'media started',
    pause: 'media paused',
    scroll: 'the page scrolled',
    fullscreenchange: 'full screen was toggled',
    copy: 'text was copied',
  };
  for (const [name, description] of Object.entries(events)) {
    const listener = (): void => {
      if (!acting) {
        ambientEvents.add(name);
      } else if (!ambientEvents.has(name)) {
        changes.add(description);
      }
    };
    document.addEventListener(name, listener, true);
    undo.push(() => document.removeEventListener(name, listener, true));
  }

  const watchCall = (owner: object | undefined, name: string, description: string): void => {
    const target = owner as Record<string, unknown> | undefined;
    const original = target?.[name];
    if (target === undefined || typeof original !== 'function') {
      return;
    }
    const own = Object.getOwnPropertyDescriptor(target, name);
    try {
      target[name] = function (this: unknown, ...args: unknown[]): unknown {
        changes.add(description);
        return (original as (...values: unknown[]) => unknown).apply(this, args);
      };
      undo.push(() => {
        delete target[name];
        if (own !== undefined) {
          Object.defineProperty(target, name, own);
        }
      });
    } catch {
      // A page can lock these functions. The other signals still apply.
    }
  };
  watchCall(navigator.clipboard, 'writeText', 'text was copied');
  watchCall(navigator.clipboard, 'write', 'content was copied');
  watchCall(window, 'print', 'the print dialog was requested');

  const controls = (): string =>
    JSON.stringify(
      Array.from(document.querySelectorAll<HTMLInputElement>('input, select, textarea')).map(
        (control) => [control.value, control.checked],
      ),
    );
  const storage = (): string => {
    try {
      return JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    } catch {
      return '';
    }
  };
  let before = { controls: '', storage: '', title: '', focus: null as Element | null };

  (window as ProbeWindow).__prevueProbe = {
    begin: () => {
      handle(observer.takeRecords());
      changes.clear();
      before = {
        controls: controls(),
        storage: storage(),
        title: document.title,
        focus: document.activeElement,
      };
      acting = true;
    },
    read: () => {
      handle(observer.takeRecords());
      const found = new Set(changes);
      for (const [element, values] of attributes) {
        for (const [name, old] of values) {
          if (element.isConnected && element.getAttribute(name) !== old) {
            found.add(`${name} changed on ${label(element)}`);
          }
        }
      }
      for (const [node, old] of texts) {
        if (node.isConnected && node.nodeValue !== old) {
          found.add(`text changed in ${label(node)}`);
        }
      }
      // Replacing content with the same content, for example after a spinner, changes nothing.
      const gone = Array.from(removed)
        .filter((node) => !node.isConnected)
        .map(visibleContent);
      for (const node of added) {
        const content = node.isConnected ? visibleContent(node) : '';
        const same = gone.indexOf(content);
        if (same >= 0) {
          gone.splice(same, 1);
        } else if (content !== '') {
          found.add(`content was added to ${label(node.parentNode ?? node)}`);
        }
      }
      if (gone.some((content) => content !== '')) {
        found.add('content was removed');
      }
      if (controls() !== before.controls) {
        found.add('a form value changed');
      }
      if (storage() !== before.storage) {
        found.add('browser storage changed');
      }
      if (document.title !== before.title) {
        found.add('the page title changed');
      }
      const focus = document.activeElement;
      // Clicking a button focuses that button, which says nothing about whether it works.
      if (
        focus !== before.focus &&
        focus !== null &&
        focus !== document.body &&
        !focus.matches(
          'button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]',
        )
      ) {
        found.add(`focus moved to ${label(focus)}`);
      }
      return {
        changes: Array.from(found),
        activity: Array.from(activity).slice(0, 10),
        hasCanvas: document.querySelector('canvas') !== null,
      };
    },
    remove: () => {
      observer.disconnect();
      for (const step of undo) {
        step();
      }
    },
  };
}
