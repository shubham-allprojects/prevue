export class BrowserTestingCancelledError extends Error {
  constructor() {
    super('Browser testing was cancelled.');
    this.name = 'BrowserTestingCancelledError';
  }
}

export class BrowserTestingTimeoutError extends Error {
  constructor() {
    super('Browser testing execution timed out.');
    this.name = 'BrowserTestingTimeoutError';
  }
}
