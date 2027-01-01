'use client';

import { useEffect } from 'react';

function tabbableElements(): HTMLElement[] {
  const selector = 'a[href], button, input, select, textarea, [tabindex]';
  return [...document.querySelectorAll<HTMLElement>(selector)].filter((element) => {
    if (element.tabIndex < 0 || element.hasAttribute('disabled')) {
      return false;
    }
    if (element.closest('[hidden], [aria-hidden="true"], [inert]')) {
      return false;
    }
    return element.getClientRects().length > 0;
  });
}

/** Safari leaves links out of the Tab order, and Firefox can skip the header after one full cycle. */
export function KeyboardNavigation() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey) {
        return;
      }
      const active = document.activeElement;
      if (active !== document.body && active !== document.documentElement) {
        return;
      }
      const items = tabbableElements();
      const target = event.shiftKey ? items.at(-1) : items[0];
      if (!target) {
        return;
      }
      event.preventDefault();
      target.focus();
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return null;
}
