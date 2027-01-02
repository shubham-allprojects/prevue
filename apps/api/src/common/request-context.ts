import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { clientIpFromRequest } from './client-ip.js';

type RequestContext = {
  clientIp: string;
};

const storage = new AsyncLocalStorage<RequestContext>();

export function requestContextMiddleware(
  request: Request,
  _response: Response,
  next: NextFunction,
): void {
  storage.run({ clientIp: clientIpFromRequest(request) }, () => next());
}

export function currentClientIp(): string {
  return storage.getStore()?.clientIp ?? 'unknown';
}
