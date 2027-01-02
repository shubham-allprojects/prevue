import type { NextFunction, Request, Response } from 'express';
import { DatabaseSync } from 'node:sqlite';
import { getSqliteDatabasePath } from '../database/storage-paths.js';
import { clientIpFromRequest } from './client-ip.js';
import {
  isPublicMode,
  PUBLIC_RATE_WINDOW_MS,
  PUBLIC_READ_LIMIT,
  PUBLIC_WRITE_LIMIT,
} from './public-mode.js';

type Bucket = { count: number; resetAt: number };

let database: DatabaseSync | null = null;
let databasePath: string | null = null;

export function rateLimitMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (!isPublicMode()) {
    next();
    return;
  }

  const isRead = request.method === 'GET' || request.method === 'HEAD';
  const limit = isRead ? PUBLIC_READ_LIMIT : PUBLIC_WRITE_LIMIT;
  const key = `${clientIpFromRequest(request)}:${isRead ? 'read' : 'write'}`;
  const now = Date.now();

  let bucket: Bucket;
  try {
    bucket = takeBucket(key, now);
  } catch {
    response.status(503).json({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'Request limits could not be checked. Try again shortly.',
    });
    return;
  }

  if (bucket.count > limit) {
    response.setHeader(
      'Retry-After',
      String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))),
    );
    response.status(429).json({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many requests. Wait a minute and try again.',
    });
    return;
  }
  next();
}

function takeBucket(key: string, now: number): Bucket {
  const db = openRateLimitDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    pruneExpiredBuckets(db, now);
    const nextResetAt = now + PUBLIC_RATE_WINDOW_MS;
    db.prepare(
      `INSERT INTO RateLimitBucket ("key", "count", "resetAt")
       VALUES (?, 1, ?)
       ON CONFLICT("key") DO UPDATE SET
         "count" = CASE WHEN "resetAt" <= ? THEN 1 ELSE "count" + 1 END,
         "resetAt" = CASE WHEN "resetAt" <= ? THEN ? ELSE "resetAt" END`,
    ).run(key, nextResetAt, now, now, nextResetAt);
    const row = db
      .prepare('SELECT "count", "resetAt" FROM RateLimitBucket WHERE "key" = ?')
      .get(key) as { count: number; resetAt: number | bigint } | undefined;
    if (row === undefined) {
      throw new Error('Rate-limit bucket was not stored.');
    }
    db.exec('COMMIT');
    return { count: Number(row.count), resetAt: Number(row.resetAt) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function pruneExpiredBuckets(db: DatabaseSync, now: number): void {
  db.prepare('DELETE FROM RateLimitBucket WHERE "resetAt" <= ?').run(now);
}

function openRateLimitDatabase(): DatabaseSync {
  const path = getSqliteDatabasePath();
  if (database !== null && databasePath === path) {
    return database;
  }
  closeRateLimitStore();
  database = new DatabaseSync(path, { timeout: 5000 });
  databasePath = path;
  return database;
}

export function closeRateLimitStore(): void {
  database?.close();
  database = null;
  databasePath = null;
}

export function resetRateLimitBuckets(): void {
  try {
    const db = openRateLimitDatabase();
    db.exec('DELETE FROM RateLimitBucket');
  } catch {
    // Tests reset storage after unstubbing public mode; a missing table is then expected.
  } finally {
    closeRateLimitStore();
  }
}
