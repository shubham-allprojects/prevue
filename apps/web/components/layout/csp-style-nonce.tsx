'use client';

import { useEffect } from 'react';

function pageNonce(): string {
  const tagged = document.querySelector('script[nonce], link[rel="stylesheet"][nonce]');
  if (!(tagged instanceof HTMLElement)) {
    return '';
  }
  return tagged.nonce || tagged.getAttribute('nonce') || '';
}

function applyNonce(node: Node, nonce: string) {
  if (!(node instanceof HTMLElement) || nonce === '') {
    return;
  }
  if (node instanceof HTMLStyleElement || (node instanceof HTMLLinkElement && node.rel === 'stylesheet')) {
    if (!node.nonce) {
      node.nonce = nonce;
    }
  }
}

/** WebKit blocks stylesheets that Next.js inserts without the page CSP nonce. */
export function CspStyleNonce() {
  useEffect(() => {
    const nonce = pageNonce();
    if (nonce === '') {
      return;
    }
    document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => applyNonce(node, nonce));
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => applyNonce(node, nonce));
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
