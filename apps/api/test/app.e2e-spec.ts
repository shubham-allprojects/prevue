import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({
        status: 'ok',
        service: 'prevue-api',
        application: { status: 'ok' },
        database: { status: 'ok' },
        storage: { status: 'ok' },
      });
  });

  it('/metrics (GET)', async () => {
    const response = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(response.body.service).toBe('prevue-api');
    expect(response.body.requests.total).toBeGreaterThanOrEqual(0);
    expect(response.body.memory.rssBytes).toBeGreaterThan(0);
    expect(response.body.database.queryDurationMs).toBeGreaterThanOrEqual(0);
    expect(response.body.database.databaseBytes).toBeGreaterThan(0);
  });

  it('/openapi.json (GET)', async () => {
    const response = await request(app.getHttpServer()).get('/openapi.json').expect(200);
    expect(response.body.openapi).toBe('3.0.3');
    expect(response.body.paths['/scans']).toBeDefined();
  });

  it('/owner (GET)', () => {
    return request(app.getHttpServer()).get('/owner').expect(200).expect({
      name: 'Shubham Parab',
      label: 'Owner: Shubham Parab',
      publicDemo: false,
      aiScanEnabled: true,
    });
  });

  afterEach(async () => {
    await app.close();
  });
});
