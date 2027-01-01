import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateTls } from './checks.js';
import { inspectTls } from './tls-inspect.js';

const OPENSSL_CANDIDATES = ['C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'openssl'];

describe('tls inspection', () => {
  it('inspects a local HTTPS fixture and reports an untrusted certificate', async () => {
    const openssl = OPENSSL_CANDIDATES.find(
      (candidate) => candidate === 'openssl' || exists(candidate),
    );
    if (openssl === undefined) {
      throw new Error('OpenSSL is required to create the local HTTPS fixture.');
    }

    const directory = mkdtempSync(join(tmpdir(), 'prevue-tls-'));
    const keyPath = join(directory, 'key.pem');
    const certPath = join(directory, 'cert.pem');
    execFileSync(openssl, [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '2',
      '-nodes',
      '-subj',
      '/CN=127.0.0.1',
    ]);

    const server = createServer(
      {
        key: readFileSync(keyPath),
        cert: readFileSync(certPath),
      },
      (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
      },
    );

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('HTTPS fixture did not bind a TCP port.');
    }

    try {
      const inspection = await inspectTls('127.0.0.1', address.port, 5000);
      expect(inspection.protocol?.startsWith('TLS')).toBe(true);
      const results = evaluateTls(`https://127.0.0.1:${address.port}/`, inspection, '127.0.0.1');
      expect(results.find((result) => result.checkId === 'sec.tls.untrusted')?.outcome).toBe(
        'fail',
      );
      expect(results.find((result) => result.checkId === 'sec.tls.protocol')?.outcome).toBe('pass');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

function exists(path: string): boolean {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}
