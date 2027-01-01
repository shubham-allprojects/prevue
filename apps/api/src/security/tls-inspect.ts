import { isIP } from 'node:net';
import { connect } from 'node:tls';
import { createSafeLookup } from '../applications/ssrf-connect.js';
import { assertResolvedAddressAllowed, isLoopbackHostname } from '../applications/target-url.js';
import type { TlsInspection } from './checks.js';

export async function inspectTls(
  hostname: string,
  port: number,
  timeoutMs: number,
): Promise<TlsInspection> {
  const allowLoopback = isLoopbackHostname(hostname);
  if (isIPAddress(hostname)) {
    assertResolvedAddressAllowed(hostname, allowLoopback);
  }

  return new Promise((resolve, reject) => {
    const socket = connect(
      {
        host: hostname,
        port,
        servername: isIPAddress(hostname) ? undefined : hostname,
        rejectUnauthorized: false,
        lookup: createSafeLookup(allowLoopback),
      },
      () => {
        const certificate = socket.getPeerCertificate();
        const inspection: TlsInspection = {
          protocol: socket.getProtocol(),
          authorized: socket.authorized,
          authorizationError: socket.authorized
            ? null
            : String(socket.authorizationError ?? 'unauthorized'),
          validTo: certificate.valid_to ?? null,
          subjectAltNames: parseAltNames(certificate.subjectaltname),
          commonName: firstName(certificate.subject?.CN),
        };
        socket.end();
        resolve(inspection);
      },
    );

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error('TLS inspection timed out.'));
    });
    socket.on('error', (error) => {
      reject(error);
    });
  });
}

function isIPAddress(hostname: string): boolean {
  return isIP(hostname) !== 0;
}

function firstName(value: string | string[] | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function parseAltNames(value: string | undefined): string[] {
  if (value === undefined || value.trim() === '') {
    return [];
  }
  return value
    .split(',')
    .map((item) =>
      item
        .trim()
        .replace(/^DNS:/i, '')
        .replace(/^IP Address:/i, ''),
    )
    .filter((item) => item.length > 0);
}
