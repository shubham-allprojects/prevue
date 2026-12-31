export class AccessibilityCancelledError extends Error {
  constructor() {
    super('Accessibility testing was cancelled.');
    this.name = 'AccessibilityCancelledError';
  }
}

export class AccessibilityTimeoutError extends Error {
  constructor() {
    super('Accessibility testing execution timed out.');
    this.name = 'AccessibilityTimeoutError';
  }
}
