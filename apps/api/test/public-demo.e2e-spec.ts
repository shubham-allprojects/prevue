import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const PUBLIC_HOST = 'prevue.example.com';
const PUBLIC_ORIGIN = 'https://prevue.example.com';

describe('Public demo (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.PREVUE_PUBLIC = '1';
    process.env.PREVUE_PUBLIC_HOST = PUBLIC_HOST;
    process.env.PREVUE_WEB_ORIGIN = PUBLIC_ORIGIN;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
    delete process.env.PREVUE_PUBLIC;
    delete process.env.PREVUE_PUBLIC_HOST;
    delete process.env.PREVUE_WEB_ORIGIN;
  });

  it('accepts the public host through the reverse proxy and hides operational endpoints', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .set('Host', PUBLIC_HOST)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('Origin', PUBLIC_ORIGIN)
      .expect(200);
    await request(app.getHttpServer())
      .get('/metrics')
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .expect(404);
    await request(app.getHttpServer()).get('/health').set('Host', 'attacker.example').expect(403);
  });

  it('rejects AI Advanced Scan and localhost targets', async () => {
    const application = await request(app.getHttpServer())
      .post('/applications')
      .set('Origin', PUBLIC_ORIGIN)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('X-Forwarded-For', '203.0.113.40')
      .send({ name: 'Public demo', baseUrl: 'https://example.com/public-demo' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/scans')
      .set('Origin', PUBLIC_ORIGIN)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('X-Forwarded-For', '203.0.113.40')
      .send({ applicationId: application.body.id, mode: 'ai_advanced' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/applications')
      .set('Origin', PUBLIC_ORIGIN)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('X-Forwarded-For', '203.0.113.41')
      .send({ name: 'Loopback', baseUrl: 'http://localhost:3100' })
      .expect(400);
  });

  it('returns 429 after five stored scans from the same IP', async () => {
    const clientIp = '203.0.113.50';
    for (let index = 0; index < 5; index += 1) {
      await prisma.scanSubmission.create({
        data: {
          clientIp,
          scanId: `quota-${index}`,
          createdAt: new Date(Date.now() - (index + 2) * 120_000),
        },
      });
    }
    const application = await prisma.targetApplication.create({
      data: { name: 'Quota', baseUrl: 'https://example.com/public-quota' },
    });
    const response = await request(app.getHttpServer())
      .post('/scans')
      .set('Origin', PUBLIC_ORIGIN)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('X-Forwarded-For', clientIp)
      .send({ applicationId: application.id, mode: 'standard' })
      .expect(429);
    expect(response.body.message).toContain('5 scans per IP');
  });

  it('returns 429 during the scan submission cooldown', async () => {
    const clientIp = '203.0.113.60';
    await prisma.scanSubmission.create({
      data: { clientIp, scanId: 'cooldown-scan', createdAt: new Date() },
    });
    const application = await prisma.targetApplication.create({
      data: { name: 'Cooldown', baseUrl: 'https://example.com/public-cooldown' },
    });
    const response = await request(app.getHttpServer())
      .post('/scans')
      .set('Origin', PUBLIC_ORIGIN)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('X-Forwarded-For', clientIp)
      .send({ applicationId: application.id, mode: 'standard' })
      .expect(429);
    expect(response.body.message).toContain('wait a minute');
  });

  it('starts only one of two concurrent scans from the same IP', async () => {
    const clientIp = '203.0.113.70';
    const application = await prisma.targetApplication.create({
      data: { name: 'Concurrent', baseUrl: 'https://example.com/public-concurrent' },
    });
    const start = () =>
      request(app.getHttpServer())
        .post('/scans')
        .set('Origin', PUBLIC_ORIGIN)
        .set('X-Forwarded-Host', PUBLIC_HOST)
        .set('X-Forwarded-For', clientIp)
        .send({ applicationId: application.id, mode: 'standard' });
    const [first, second] = await Promise.all([start(), start()]);
    const statuses = [first.status, second.status].sort();
    expect(statuses[0]).toBe(201);
    expect([409, 429]).toContain(statuses[1]);
    const started = first.status === 201 ? first.body.id : second.body.id;
    await request(app.getHttpServer())
      .post(`/scans/${started}/cancel`)
      .set('Origin', PUBLIC_ORIGIN)
      .set('X-Forwarded-Host', PUBLIC_HOST)
      .set('X-Forwarded-For', clientIp);
  });
});
