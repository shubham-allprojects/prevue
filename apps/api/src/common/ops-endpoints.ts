import type { NextFunction, Request, Response } from 'express';
import { isDirectLoopbackRequest } from './client-ip.js';
import { isPublicMode } from './public-mode.js';

const PRIVATE_PATHS = new Set(['/metrics', '/openapi.json']);

export function opsEndpointsMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const path = (request.originalUrl ?? request.url).split('?')[0] ?? '';
  if (!isPublicMode() || !PRIVATE_PATHS.has(path)) {
    next();
    return;
  }
  if (isDirectLoopbackRequest(request)) {
    next();
    return;
  }
  response.status(404).json({ statusCode: 404, error: 'Not Found', message: 'Not found.' });
}
