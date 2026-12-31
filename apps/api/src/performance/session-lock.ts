export class LighthouseSessionLock {
  private chain: Promise<void> = Promise.resolve();
  private active = 0;

  get activeSessions(): number {
    return this.active;
  }

  async runExclusive<T>(work: () => Promise<T>): Promise<T> {
    let release: () => void = () => undefined;
    const previous = this.chain;
    this.chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    this.active += 1;
    try {
      return await work();
    } finally {
      this.active -= 1;
      release();
    }
  }
}

export const lighthouseSessionLock = new LighthouseSessionLock();
