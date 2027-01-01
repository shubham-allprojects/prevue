import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { deleteScansForApplications } from './cleanup-scans.js';

type ApplicationBody = {
  id: string;
  name: string;
  baseUrl: string;
  apiBaseUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

describe('Applications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const createdIds: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterEach(async () => {
    if (createdIds.length === 0) {
      return;
    }

    const ids = createdIds.splice(0, createdIds.length);
    await deleteScansForApplications(prisma, ids);
    await prisma.targetApplication.deleteMany({
      where: { id: { in: ids } },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates and lists a target application', async () => {
    const suffix = randomUUID();
    const createResponse = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: ` Shop ${suffix} `,
        baseUrl: `http://localhost:4173/${suffix}`,
        apiBaseUrl: `http://127.0.0.1:4174/${suffix}`,
      })
      .expect(201);

    const created = createResponse.body as ApplicationBody;
    createdIds.push(created.id);

    expect(created.name).toBe(`Shop ${suffix}`);
    expect(created.baseUrl).toBe(`http://localhost:4173/${suffix}`);
    expect(created.apiBaseUrl).toBe(`http://127.0.0.1:4174/${suffix}`);

    const persisted = await prisma.targetApplication.findUnique({
      where: { id: created.id },
    });
    expect(persisted?.baseUrl).toBe(created.baseUrl);

    const listResponse = await request(app.getHttpServer())
      .get('/applications')
      .query({ page: 1, limit: 10 })
      .expect(200);
    const listed = (listResponse.body as { items: ApplicationBody[] }).items.find(
      (item) => item.id === created.id,
    );
    expect(listed?.name).toBe(created.name);
  });

  it('rejects invalid names, URLs, and unknown fields', async () => {
    await request(app.getHttpServer())
      .post('/applications')
      .send({ name: '', baseUrl: 'http://localhost:4173' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/applications')
      .send({ name: 'Docs', baseUrl: 'file:///tmp/app' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/applications')
      .send({ name: 'Docs', baseUrl: 'http://192.168.0.20' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/applications')
      .send({ name: 'Docs', baseUrl: 'http://169.254.169.254/latest' })
      .expect(400);

    const unresolved = await request(app.getHttpServer())
      .post('/applications')
      .send({ name: 'Docs', baseUrl: 'https://this-host-does-not-exist-prevue.invalid/' })
      .expect(400);
    expect(JSON.stringify(unresolved.body)).toContain('URL hostname could not be resolved.');

    await request(app.getHttpServer())
      .post('/applications')
      .send({ name: 'Docs', baseUrl: 'http://localhost:4173', extra: true })
      .expect(400);
  });

  it('returns conflict for duplicate base URLs', async () => {
    const suffix = randomUUID();
    const payload = {
      name: `Duplicate ${suffix}`,
      baseUrl: `http://localhost:4180/${suffix}`,
    };

    const created = await request(app.getHttpServer())
      .post('/applications')
      .send(payload)
      .expect(201);
    createdIds.push((created.body as ApplicationBody).id);

    await request(app.getHttpServer()).post('/applications').send(payload).expect(409);
  });
});
