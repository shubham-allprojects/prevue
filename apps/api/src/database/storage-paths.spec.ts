import { getPrevueDataDir } from './storage-paths.js';

describe('getPrevueDataDir', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps local data inside the repository', () => {
    vi.stubEnv('PREVUE_DATA_DIR', 'C:/outside-prevue-data');
    expect(() => getPrevueDataDir()).toThrow(
      'PREVUE_DATA_DIR must stay inside the Prevue repository.',
    );
  });

  it('allows an absolute data folder in public mode', () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    vi.stubEnv('PREVUE_DATA_DIR', 'C:/var/lib/prevue');
    expect(getPrevueDataDir().replaceAll('\\', '/')).toContain('/var/lib/prevue');
  });

  it('keeps public data outside the repository', () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    vi.stubEnv('PREVUE_DATA_DIR', 'data');
    expect(() => getPrevueDataDir()).toThrow(
      'PREVUE_DATA_DIR must stay outside the Prevue repository in public mode.',
    );
  });
});
