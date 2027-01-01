import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { allowLoopbackForUrl, createSafeLookup } from './ssrf-connect.js';
import { assertResolvedAddressAllowed } from './target-url.js';

export type SafeHttpResponse = {
  status: number;
  headers: Record<string, string>;
  setCookie: string[];
  body: Buffer;
};

const DEFAULT_MAX_BODY_BYTES = 1_000_000;

export async function safeHttpGet(
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string>; maxBytes?: number },
): Promise<SafeHttpResponse> {
  const parsed = new URL(url);
  const requester = parsed.protocol === 'https:' ? httpsRequest : httpRequest;
  const hostname = stripIpv6Brackets(parsed.hostname);
  const allowLoopback = allowLoopbackForUrl(url);
  if (isIP(hostname) !== 0) {
    assertResolvedAddressAllowed(hostname, allowLoopback);
  }

  return new Promise((resolve, reject) => {
    const request = requester(
      parsed,
      {
        method: 'GET',
        headers: init.headers,
        signal: init.signal,
        lookup: createSafeLookup(allowLoopback),
        servername: isIP(hostname) === 0 ? hostname : undefined,
      },
      (response) => {
        collectBody(response, init.maxBytes ?? DEFAULT_MAX_BODY_BYTES)
          .then((body) => {
            resolve({
              status: response.statusCode ?? 0,
              headers: flattenHeaders(response.headers),
              setCookie: readSetCookie(response.headers),
              body,
            });
          })
          .catch(reject);
      },
    );

    request.on('error', (error) => {
      if (init.signal.aborted) {
        const abortError = new Error('Aborted');
        abortError.name = 'AbortError';
        reject(abortError);
        return;
      }
      reject(error);
    });
    request.end();
  });
}

function collectBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (body: Buffer) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(body);
    };

    response.on('data', (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      const remaining = maxBytes + 1 - total;
      if (remaining <= 0) {
        response.destroy();
        finish(Buffer.concat(chunks, total));
        return;
      }
      const slice = buffer.byteLength > remaining ? buffer.subarray(0, remaining) : buffer;
      chunks.push(slice);
      total += slice.byteLength;
      if (total > maxBytes) {
        response.destroy();
        finish(Buffer.concat(chunks, total));
      }
    });
    response.on('end', () => finish(Buffer.concat(chunks, total)));
    response.on('error', (error) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    });
  });
}

function flattenHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const flattened: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || key.toLowerCase() === 'set-cookie') {
      continue;
    }
    flattened[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return flattened;
}

function readSetCookie(headers: IncomingHttpHeaders): string[] {
  const value = headers['set-cookie'];
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}
