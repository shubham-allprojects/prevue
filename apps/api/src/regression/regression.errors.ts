export class RegressionCancelledError extends Error {
  constructor() {
    super('Regression testing was cancelled.');
    this.name = 'RegressionCancelledError';
  }
}

export class RegressionTimeoutError extends Error {
  constructor() {
    super('Regression testing execution timed out.');
    this.name = 'RegressionTimeoutError';
  }
}
