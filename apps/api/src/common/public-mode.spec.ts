import {
  assertPublicStartup,
  isAiScanEnabled,
  isPublicMode,
  readPublicHost,
} from './public-mode.js';

function stubPublicEnv(): void {
  vi.stubEnv('PREVUE_PUBLIC', '1');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('IS_LOCAL', 'false');
  vi.stubEnv('PREVUE_PUBLIC_HOST', 'prevue.example.com');
  vi.stubEnv('PREVUE_WEB_ORIGIN', 'https://prevue.example.com');
  vi.stubEnv('PREVUE_DATA_DIR', '/var/lib/prevue');
  vi.stubEnv('DATABASE_URL', 'file:/var/lib/prevue/prevue.db');
  vi.stubEnv('PREVUE_BACKUP_KEY', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  vi.stubEnv('PREVUE_BACKUP_DIR', '/var/backups/prevue');
  vi.stubEnv('PREVUE_TRUSTED_PROXY', '127.0.0.1,::1');
}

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
    stubPublicEnv();
    expect(readPublicHost()).toBe('prevue.example.com');
    expect(() => assertPublicStartup()).not.toThrow();
    vi.stubEnv('PREVUE_WEB_ORIGIN', 'http://prevue.example.com');
    expect(() => assertPublicStartup()).toThrow('PREVUE_WEB_ORIGIN');
  });

  it('rejects public mode when AI local mode or backup secrets are missing', () => {
    stubPublicEnv();
    vi.stubEnv('IS_LOCAL', 'true');
    expect(() => assertPublicStartup()).toThrow('IS_LOCAL');
    stubPublicEnv();
    vi.stubEnv('PREVUE_BACKUP_KEY', '');
    expect(() => assertPublicStartup()).toThrow('PREVUE_BACKUP_KEY');
  });
});
