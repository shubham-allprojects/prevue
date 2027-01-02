export type PageQualityIssue = {
  checkId: string;
  observation: string;
};

export type PageQualitySnapshot = {
  issues: PageQualityIssue[];
  busyIndicators: string[];
};

// Runs in the page. Keep it free of module imports.
export function collectPageQuality(): PageQualitySnapshot {
  const issues: PageQualityIssue[] = [];
  const busyIndicators: string[] = [];
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  const visible = (element: Element): boolean => {
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity) !== 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };

  const label = (element: Element): string => {
    const html = element as HTMLElement;
    const name =
      html.getAttribute('aria-label') ||
      html.getAttribute('alt') ||
      html.id ||
      (html.innerText || html.textContent || '').replace(/\s+/g, ' ').trim();
    return (name || html.tagName.toLowerCase()).slice(0, 80);
  };

  if (document.documentElement.scrollWidth > viewportWidth + 8) {
    issues.push({
      checkId: 'ui.overflow',
      observation: `The page is ${document.documentElement.scrollWidth}px wide in a ${viewportWidth}px viewport.`,
    });
  }

  for (const image of Array.from(document.images)) {
    const src = image.currentSrc || image.src;
    if (!src || src.startsWith('data:')) {
      continue;
    }
    if (image.complete && image.naturalWidth === 0) {
      issues.push({
        checkId: 'ui.broken_image',
        observation: `Image ${label(image)} failed to load from ${src}.`,
      });
    }
  }

  const textNodes = Array.from(document.querySelectorAll('p, h1, h2, h3, li, td, th, label, span, a, button'));
  for (const node of textNodes.slice(0, 80)) {
    if (!visible(node)) {
      continue;
    }
    const style = window.getComputedStyle(node);
    const visuallyHidden =
      node.classList.contains('sr-only') ||
      (node.clientWidth <= 1 && node.clientHeight <= 1) ||
      (style.position === 'absolute' && node.clientWidth <= 1);
    const clipped =
      !visuallyHidden &&
      node.clientWidth > 1 &&
      node.clientHeight > 1 &&
      (style.overflow === 'hidden' || style.overflowX === 'hidden' || style.textOverflow === 'clip') &&
      (node.scrollWidth > node.clientWidth + 2 || node.scrollHeight > node.clientHeight + 2);
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (clipped && text.length > 12 && !(node as HTMLElement).title) {
      issues.push({
        checkId: 'ui.clipped_text',
        observation: `Text in ${label(node)} is clipped by its container.`,
      });
      break;
    }
  }

  const controls = Array.from(
    document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="tab"]'),
  ).filter(visible);
  outer: for (let i = 0; i < controls.length; i += 1) {
    const left = controls[i].getBoundingClientRect();
    for (let j = i + 1; j < controls.length; j += 1) {
      if (controls[i].contains(controls[j]) || controls[j].contains(controls[i])) {
        continue;
      }
      const right = controls[j].getBoundingClientRect();
      const overlapX = Math.min(left.right, right.right) - Math.max(left.left, right.left);
      const overlapY = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
      if (overlapX > 8 && overlapY > 8) {
        issues.push({
          checkId: 'ui.overlap',
          observation: `${label(controls[i])} overlaps ${label(controls[j])}.`,
        });
        break outer;
      }
    }
  }

  const main = document.querySelector('main, [role="main"], h1');
  if (main !== null && !visible(main) && (document.body?.innerText ?? '').trim().length > 0) {
    issues.push({
      checkId: 'ui.hidden_content',
      observation: `Important content ${label(main)} is not visible.`,
    });
  }

  for (const control of controls.slice(0, 20)) {
    const rect = control.getBoundingClientRect();
    if (
      rect.bottom < 0 ||
      rect.right < 0 ||
      rect.top > window.innerHeight ||
      rect.left > viewportWidth
    ) {
      continue;
    }
    const x = Math.min(viewportWidth - 1, Math.max(0, rect.left + rect.width / 2));
    const y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    const top = document.elementFromPoint(x, y);
    if (top !== null && top !== control && !control.contains(top) && !top.contains(control)) {
      issues.push({
        checkId: 'ui.covered',
        observation: `${label(control)} is covered by ${label(top)} and cannot be used.`,
      });
      break;
    }
    const style = window.getComputedStyle(control);
    if (
      (style.position === 'fixed' || style.position === 'absolute') &&
      (rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > viewportWidth)
    ) {
      issues.push({
        checkId: 'ui.offscreen',
        observation: `${label(control)} is positioned outside the visible viewport.`,
      });
      break;
    }
  }

  for (const link of Array.from(document.querySelectorAll('a[target="_blank"]'))) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase();
    if (!rel.includes('noopener') && !rel.includes('noreferrer')) {
      issues.push({
        checkId: 'sec.dom.unsafe_blank',
        observation: `Link ${label(link)} opens a new tab without noopener or noreferrer.`,
      });
      break;
    }
  }

  if (document.querySelector('[onclick], [onmouseover], [onerror]')) {
    issues.push({
      checkId: 'sec.dom.inline_handler',
      observation: 'The page uses inline event-handler attributes.',
    });
  }

  const unnamed = Array.from(document.querySelectorAll('button, a[href], input, select, textarea')).find(
    (node) => {
      if (!visible(node)) {
        return false;
      }
      const html = node as HTMLElement;
      const name =
        html.getAttribute('aria-label') ||
        html.getAttribute('aria-labelledby') ||
        (html as HTMLInputElement).labels?.[0]?.textContent ||
        html.innerText ||
        html.getAttribute('title') ||
        html.getAttribute('placeholder');
      return (name ?? '').trim().length === 0;
    },
  );
  if (unnamed) {
    issues.push({
      checkId: 'a11y.unnamed_control',
      observation: `A visible ${unnamed.tagName.toLowerCase()} has no accessible name.`,
    });
  }

  const busy = Array.from(
    document.querySelectorAll('[aria-busy="true"], [role="progressbar"], .spinner, .loading, [data-loading="true"]'),
  ).filter((element) => {
    if (!visible(element)) {
      return false;
    }
    if (element.getAttribute('role') === 'progressbar' && element.hasAttribute('aria-valuenow')) {
      return false;
    }
    return true;
  });
  for (const item of busy) {
    busyIndicators.push(label(item));
  }

  for (const link of Array.from(document.querySelectorAll('a[href]'))) {
    const href = link.getAttribute('href') ?? '';
    if (/^\s*javascript:/i.test(href)) {
      issues.push({
        checkId: 'sec.dom.javascript_url',
        observation: `Link ${label(link)} uses a javascript: URL.`,
      });
      break;
    }
  }

  const query = new URLSearchParams(location.search);
  for (const [key, value] of query.entries()) {
    if (value.length < 4) {
      continue;
    }
    if ((document.body?.innerHTML ?? '').includes(value) && /[<>]/.test(value)) {
      issues.push({
        checkId: 'sec.dom.reflected_query',
        observation: `Query value ${key} is reflected in the page HTML.`,
      });
      break;
    }
  }

  void viewportHeight;
  return { issues: issues.slice(0, 12), busyIndicators };
}

export function interpretBusyIndicators(busyIndicators: string[], waitedMs: number): PageQualityIssue | null {
  if (busyIndicators.length === 0) {
    return null;
  }
  return {
    checkId: 'ui.loading_stuck',
    observation: `Loading indicator ${busyIndicators[0]} was still visible after ${waitedMs}ms.`,
  };
}
