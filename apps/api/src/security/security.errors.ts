export class SecurityCancelledError extends Error {
  constructor() {
    super('Security testing was cancelled.');
    this.name = 'SecurityCancelledError';
  }
}

export class SecurityTimeoutError extends Error {
  constructor() {
    super('Security testing execution timed out.');
    this.name = 'SecurityTimeoutError';
  }
}
