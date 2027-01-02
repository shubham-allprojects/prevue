import { lookup, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { assertResolvedAddressAllowed, isLoopbackHostname } from './target-url.js';

export function createSafeLookup(allowLoopback: boolean): LookupFunction {
  return ((hostname, options, callback) => {
    const normalized = stripIpv6Brackets(hostname).toLowerCase();
    const family = typeof options === 'number' ? options : options.family;
    const wantsAll = typeof options === 'object' && options !== null && options.all === true;

    const finish = (error: NodeJS.ErrnoException | null, records: LookupAddress[]): void => {
      if (error !== null) {
        callback(error, wantsAll ? [] : '', 4);
        return;
      }

      try {
        if (records.length === 0) {
          throw Object.assign(new Error('URL hostname could not be resolved.'), {
            code: 'ENOTFOUND',
          });
        }
        for (const record of records) {
          assertResolvedAddressAllowed(record.address, allowLoopback);
        }
      } catch (validationError) {
        const wrapped =
          validationError instanceof Error
            ? validationError
            : new Error('URL must not target a private or reserved address.');
        callback(wrapped as NodeJS.ErrnoException, wantsAll ? [] : '', 4);
        return;
      }

      if (wantsAll) {
        callback(null, records);
        return;
      }
      const first = records[0];
      callback(null, first.address, first.family);
    };

    if (isIP(normalized) !== 0) {
      queueMicrotask(() => {
        finish(null, [{ address: normalized, family: isIP(normalized) }]);
      });
      return;
    }

    lookup(
      normalized,
      {
        all: true,
        verbatim: true,
        family: family === 4 || family === 6 ? family : undefined,
      },
      (error, addresses) => {
        finish(error, addresses);
      },
    );
  }) as LookupFunction;
}

export function allowLoopbackForUrl(url: string): boolean {
  if (process.env.PREVUE_PUBLIC === '1') {
    return false;
  }
  try {
    return isLoopbackHostname(new URL(url).hostname);
  } catch {
    return false;
  }
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}
