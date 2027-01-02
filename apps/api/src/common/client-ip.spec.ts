import { clientIpFromRequest, isDirectLoopbackRequest } from './client-ip.js';

describe('clientIpFromRequest', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the socket address when the caller is not a trusted proxy', () => {
    expect(
      clientIpFromRequest({
        socket: { remoteAddress: '203.0.113.10' },
        headers: { 'x-forwarded-for': '198.51.100.20' },
      }),
    ).toBe('203.0.113.10');
  });

  it('uses the forwarded client only when the peer is a trusted proxy', () => {
    expect(
      clientIpFromRequest({
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'x-forwarded-for': '198.51.100.20, 127.0.0.1' },
      }),
    ).toBe('198.51.100.20');
  });

  it('treats a public forwarded host as not a direct loopback request', () => {
    vi.stubEnv('PREVUE_PUBLIC', '1');
    expect(
      isDirectLoopbackRequest({
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'x-forwarded-host': 'prevue.example.com' },
      }),
    ).toBe(false);
  });
});
