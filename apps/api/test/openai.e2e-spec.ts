import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

describe('OpenAI analysis (e2e)', () => {
  let app: INestApplication<App>;
  const originalKey = process.env.OPENAI_API_KEY;

  beforeAll(async () => {
    delete process.env.OPENAI_API_KEY;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalKey;
    }
  });

  it('keeps detection available and rejects analysis when OpenAI is not configured', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer()).get('/findings').expect(200);
    await request(app.getHttpServer()).get('/findings/missing-finding/analysis').expect(404);

    const findings = (await request(app.getHttpServer()).get('/findings').expect(200)).body as Array<{
      id: string;
    }>;
    if (findings[0] !== undefined) {
      const analysis = await request(app.getHttpServer())
        .post(`/findings/${findings[0].id}/analysis`)
        .query({ force: '1' })
        .expect(503);
      expect(JSON.stringify(analysis.body)).toContain('OpenAI is not configured');
      expect(JSON.stringify(analysis.body)).not.toContain('sk-');
    }
  });
});
