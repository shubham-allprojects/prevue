import { useEffect, type RefObject } from 'react';
import { getFindingQuery } from '@/lib/finding-query';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(
      target.closest('[role="textbox"], [role="combobox"], [role="listbox"], [role="dialog"]'),
    )
  );
}

function isOverlayOpen(target: EventTarget | null): boolean {
  return (
    Boolean(getFindingQuery()) ||
    (target instanceof HTMLElement &&
      Boolean(
        target.closest(
          '[role="dialog"], [data-slot="sheet-content"], [data-slot="dialog-content"]',
        ),
      )) ||
    Boolean(
      document.querySelector(
        '[data-slot="sheet-content"], [data-slot="dialog-content"], [role="dialog"][data-open]',
      ),
    )
  );
}

// Focuses the search box on "/" or Ctrl/Cmd+K, unless the user is typing or a dialog is open.
export function useSearchShortcut(searchInputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.repeat) {
        return;
      }
      if (isOverlayOpen(event.target)) {
        return;
      }

      const isSearchShortcut =
        event.key === '/' && !event.ctrlKey && !event.metaKey && !isTypingTarget(event.target);
      const isCommandSearch =
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.shiftKey;

      if (!isSearchShortcut && !isCommandSearch) {
        return;
      }

      if (!searchInputRef.current) {
        return;
      }

      event.preventDefault();
      searchInputRef.current.focus();
      searchInputRef.current.select();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchInputRef]);
}
