export class ApiTestingCancelledError extends Error {
  constructor() {
    super('API testing was cancelled.');
    this.name = 'ApiTestingCancelledError';
  }
}

export class ApiTestingTimeoutError extends Error {
  constructor() {
    super('API testing execution timed out.');
    this.name = 'ApiTestingTimeoutError';
  }
}
