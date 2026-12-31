export class FindingsCancelledError extends Error {
  constructor() {
    super('Finding intelligence was cancelled.');
    this.name = 'FindingsCancelledError';
  }
}

export class FindingsTimeoutError extends Error {
  constructor() {
    super('Finding intelligence execution timed out.');
    this.name = 'FindingsTimeoutError';
  }
}
