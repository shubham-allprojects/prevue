import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect, isIP, type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { allowLoopbackForUrl, createSafeLookup } from '../applications/ssrf-connect.js';
import {
  assertBrowserConnectAllowed,
  assertBrowserRequestAllowed,
  assertResolvedAddressAllowed,
  TargetUrlResolutionError,
  TargetUrlValidationError,
} from '../applications/target-url.js';

export const BLOCKED_HEADER = 'x-prevue-blocked';

// True when Prevue refused the destination, as opposed to the destination being unreachable.
export function isPolicyBlock(error: unknown): boolean {
  return error instanceof TargetUrlValidationError && !(error instanceof TargetUrlResolutionError);
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export type SsrfProxy = {
  port: number;
  close: () => Promise<void>;
};

export async function startSsrfProxy(
  scanOrigin: string,
  allowedOrigins: readonly string[] = [],
): Promise<SsrfProxy> {
  const sockets = new Set<Duplex>();
  const server = createHttpServer((req, res) => {
    void forwardHttpRequest(scanOrigin, allowedOrigins, req, res, sockets);
  });

  server.on('connect', (req, clientSocket, head) => {
    trackSocket(sockets, clientSocket);
    void forwardConnect(scanOrigin, allowedOrigins, req.url ?? '', clientSocket, head, sockets);
  });

  server.on('connection', (socket) => {
    trackSocket(sockets, socket);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  return {
    port: address.port,
    close: () => closeProxy(server, sockets),
  };
}

async function forwardHttpRequest(
  scanOrigin: string,
  allowedOrigins: readonly string[],
  req: IncomingMessage,
  res: ServerResponse,
  sockets: Set<Duplex>,
): Promise<void> {
  try {
    const targetUrl = absoluteProxyUrl(req);
    await assertBrowserRequestAllowed(targetUrl, scanOrigin, false, allowedOrigins);
    const parsed = new URL(targetUrl);
    const hostname = parsed.hostname.startsWith('[')
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;
    const allowLoopback = allowLoopbackForUrl(targetUrl);
    if (isIP(hostname) !== 0) {
      assertResolvedAddressAllowed(hostname, allowLoopback);
    }
    const requester = parsed.protocol === 'https:' ? httpsRequest : httpRequest;
    const headers = filterHeaders(req.headers, parsed.host);
    const upstream = requester(
      parsed,
      {
        method: req.method,
        headers,
        lookup: createSafeLookup(allowLoopback),
      },
      (upstreamResponse) => {
        res.writeHead(
          upstreamResponse.statusCode ?? 502,
          filterResponseHeaders(upstreamResponse.headers),
        );
        upstreamResponse.pipe(res);
      },
    );
    upstream.on('socket', (socket) => {
      trackSocket(sockets, socket);
    });
    const abortUpstream = (): void => {
      upstream.destroy();
    };
    req.on('aborted', abortUpstream);
    res.on('close', () => {
      if (!res.writableEnded) {
        abortUpstream();
      }
    });
    upstream.on('error', () => {
      if (!res.headersSent) {
        res.destroy();
        return;
      }
      res.end();
    });
    req.pipe(upstream);
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(403, isPolicyBlock(error) ? { [BLOCKED_HEADER]: '1' } : {});
    }
    res.end();
  }
}

async function forwardConnect(
  scanOrigin: string,
  allowedOrigins: readonly string[],
  authority: string,
  clientSocket: Duplex,
  head: Buffer,
  sockets: Set<Duplex>,
): Promise<void> {
  try {
    const { host, port } = parseAuthority(authority);
    const probeUrl = `https://${formatHost(host)}:${port}/`;
    await assertBrowserConnectAllowed(host, port, scanOrigin, allowedOrigins);
    const allowLoopback = allowLoopbackForUrl(probeUrl);
    if (isIP(host) !== 0) {
      assertResolvedAddressAllowed(host, allowLoopback);
    }
    const remote = await connectValidated(host, port, allowLoopback);
    trackSocket(sockets, remote);
    clientSocket.once('close', () => remote.destroy());
    remote.once('close', () => clientSocket.destroy());
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length > 0) {
      remote.write(head);
    }
    remote.pipe(clientSocket);
    clientSocket.pipe(remote);
    remote.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => remote.destroy());
  } catch {
    clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    clientSocket.destroy();
  }
}

function connectValidated(host: string, port: number, allowLoopback: boolean): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(
      {
        host,
        port,
        lookup: createSafeLookup(allowLoopback),
      },
      () => resolve(socket),
    );
    socket.once('error', reject);
  });
}

function absoluteProxyUrl(req: IncomingMessage): string {
  const raw = req.url ?? '/';
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    return raw;
  }
  const host = req.headers.host;
  if (host === undefined || host === '') {
    throw new Error('Proxy request is missing a host.');
  }
  return `http://${host}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

function parseAuthority(authority: string): { host: string; port: number } {
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end === -1) {
      throw new Error('Invalid CONNECT target.');
    }
    const host = authority.slice(1, end);
    const port = Number(authority.slice(end + 2) || '443');
    return { host, port: Number.isInteger(port) && port > 0 ? port : 443 };
  }
  const separator = authority.lastIndexOf(':');
  if (separator === -1) {
    return { host: authority, port: 443 };
  }
  const host = authority.slice(0, separator);
  const port = Number(authority.slice(separator + 1));
  return { host, port: Number.isInteger(port) && port > 0 ? port : 443 };
}

function formatHost(host: string): string {
  return host.includes(':') ? `[${host}]` : host;
}

function trackSocket(sockets: Set<Duplex>, socket: Duplex): void {
  // A kept-alive socket is handed to many requests, but needs only one close listener.
  if (sockets.has(socket)) {
    return;
  }
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
}

function filterHeaders(
  headers: IncomingMessage['headers'],
  host: string,
): Record<string, string | string[]> {
  const filtered: Record<string, string | string[]> = { host };
  for (const [key, value] of Object.entries(headers)) {
    if (
      value === undefined ||
      HOP_BY_HOP_HEADERS.has(key.toLowerCase()) ||
      key.toLowerCase() === 'host'
    ) {
      continue;
    }
    filtered[key] = value;
  }
  return filtered;
}

function filterResponseHeaders(
  headers: IncomingMessage['headers'],
): Record<string, string | string[]> {
  const filtered: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    // Only Prevue may mark a response as blocked, never the scanned site.
    if (
      value === undefined ||
      HOP_BY_HOP_HEADERS.has(key.toLowerCase()) ||
      key.toLowerCase() === BLOCKED_HEADER
    ) {
      continue;
    }
    filtered[key] = value;
  }
  return filtered;
}

async function closeProxy(server: Server, sockets: Set<Duplex>): Promise<void> {
  for (const socket of sockets) {
    socket.destroy();
  }
  sockets.clear();
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}
