import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';

type PageBody<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
};

type ScanCollections = {
  routes?: PageBody<unknown> | unknown[];
  elements?: PageBody<unknown> | unknown[];
  testResults?: PageBody<unknown> | unknown[];
};

export async function listAll<T>(
  app: INestApplication<App>,
  path: string,
  query: Record<string, string | number | undefined> = {},
): Promise<T[]> {
  const items: T[] = [];
  let page = 1;
  for (;;) {
    const response = await request(app.getHttpServer())
      .get(path)
      .query({ ...query, page, limit: 100 })
      .expect(200);
    const body = response.body as PageBody<T>;
    items.push(...body.items);
    if (items.length >= body.total || body.items.length === 0) {
      return items;
    }
    page += 1;
  }
}

export async function readScanDetails<T>(app: INestApplication<App>, id: string): Promise<T> {
  const first = await request(app.getHttpServer())
    .get(`/scans/${id}`)
    .query({ page: 1, limit: 100 })
    .expect(200);
  const body = first.body as T & ScanCollections;
  return {
    ...body,
    routes: await collectPages(app, id, 'routes', body.routes),
    elements: await collectPages(app, id, 'elements', body.elements),
    testResults: await collectPages(app, id, 'testResults', body.testResults),
  } as T;
}

async function collectPages<T>(
  app: INestApplication<App>,
  id: string,
  key: 'routes' | 'elements' | 'testResults',
  first: PageBody<T> | T[] | undefined,
): Promise<T[]> {
  if (first === undefined) {
    return [];
  }
  if (Array.isArray(first)) {
    return first;
  }
  const items = [...first.items];
  let page = 2;
  while (items.length < first.total) {
    const response = await request(app.getHttpServer())
      .get(`/scans/${id}`)
      .query({ page, limit: 100 })
      .expect(200);
    const next = (response.body as Record<string, PageBody<T>>)[key];
    if (next === undefined || next.items.length === 0) {
      break;
    }
    items.push(...next.items);
    page += 1;
  }
  return items;
}
