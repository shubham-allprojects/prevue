export class PerformanceCancelledError extends Error {
  constructor() {
    super('Performance testing was cancelled.');
    this.name = 'PerformanceCancelledError';
  }
}

export class PerformanceTimeoutError extends Error {
  constructor() {
    super('Performance testing execution timed out.');
    this.name = 'PerformanceTimeoutError';
  }
}
