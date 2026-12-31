export class CrossLayerCancelledError extends Error {
  constructor() {
    super('Cross-layer verification was cancelled.');
    this.name = 'CrossLayerCancelledError';
  }
}

export class CrossLayerTimeoutError extends Error {
  constructor() {
    super('Cross-layer verification execution timed out.');
    this.name = 'CrossLayerTimeoutError';
  }
}
