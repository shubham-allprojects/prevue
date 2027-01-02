import {
  assertPublicStartup,
  isAiScanEnabled,
  isPublicMode,
  readPublicHost,
} from './public-mode.js';

describe('public mode', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stays off unless PREVUE_PUBLIC is 1', () => {
    expect(isPublicMode()).toBe(false);
    expect(isAiScanEnabled()).toBe(false);
    vi.stubEnv('IS_LOCAL', 'false');
    expect(isAiScanEnabled()).toBe(false);
    vi.stubEnv('IS_LOCAL', 'true');
    expect(isAiScanEnabled()).toBe(true);
    vi.stubEnv('PREVUE_PUBLIC', '1');
    expect(isPublicMode()).toBe(true);
    expect(isAiScanEnabled()).toBe(false);
  });

  it('requires a public hostname and matching HTTPS origin', () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    vi.stubEnv('PREVUE_PUBLIC_HOST', 'prevue.example.com');
    vi.stubEnv('PREVUE_WEB_ORIGIN', 'https://prevue.example.com');
    expect(readPublicHost()).toBe('prevue.example.com');
    expect(() => assertPublicStartup()).not.toThrow();
    vi.stubEnv('PREVUE_WEB_ORIGIN', 'http://prevue.example.com');
    expect(() => assertPublicStartup()).toThrow('PREVUE_WEB_ORIGIN');
  });
});
