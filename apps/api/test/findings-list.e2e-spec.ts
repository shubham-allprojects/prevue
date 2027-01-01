import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

type FindingSummary = {
  id: string;
  title: string;
  severity: string;
  status: string;
  affectedUrl: string | null;
};

type PaginatedFindings = {
  items: FindingSummary[];
  page: number;
  limit: number;
  total: number;
};

describe('Findings list filters (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let applicationId = '';
  let scanId = '';
  let elementId = '';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const application = await prisma.targetApplication.create({
      data: {
        name: `Findings filter ${randomUUID()}`,
        baseUrl: `http://localhost/${randomUUID()}`,
      },
    });
    applicationId = application.id;

    const scan = await prisma.scan.create({
      data: {
        targetApplicationId: application.id,
        status: 'completed',
        configSnapshot: '{}',
        progressPercent: 100,
        currentStage: 'completed',
      },
    });
    scanId = scan.id;

    const route = await prisma.discoveredRoute.create({
      data: {
        scanId: scan.id,
        url: 'http://localhost/account/settings',
        discoverySource: 'seed',
      },
    });
    const element = await prisma.discoveredElement.create({
      data: {
        scanId: scan.id,
        routeId: route.id,
        role: 'button',
        name: 'Save',
        selectorHint: 'button.save',
      },
    });
    elementId = element.id;

    await prisma.finding.createMany({
      data: [
        {
          scanId: scan.id,
          fingerprint: 'sec.headers:http://localhost/missing',
          classification: 'confirmed_defect',
          module: 'security',
          severity: 'low',
          title: 'Referrer missing on http://localhost/missing.',
          status: 'open',
        },
        {
          scanId: scan.id,
          fingerprint: 'a11y.html-has-lang:http://localhost/missing',
          classification: 'confirmed_defect',
          module: 'accessibility',
          severity: 'high',
          title: 'html-has-lang failed for http://localhost/missing.',
          status: 'open',
        },
        {
          scanId: scan.id,
          fingerprint: `button.interaction:${element.id}`,
          classification: 'confirmed_defect',
          module: 'browser',
          severity: 'medium',
          title: `button.interaction failed for ${element.id}.`,
          status: 'resolved',
        },
        {
          scanId: scan.id,
          fingerprint: 'page.http_error:http://localhost/broken',
          classification: 'confirmed_defect',
          module: 'browser',
          severity: 'medium',
          title: 'page.http_error failed for http://localhost/broken.',
          status: 'open',
        },
      ],
    });
  });

  afterAll(async () => {
    if (scanId) {
      await prisma.scan.delete({ where: { id: scanId } }).catch(() => undefined);
    }
    if (applicationId) {
      await prisma.targetApplication
        .delete({ where: { id: applicationId } })
        .catch(() => undefined);
    }
    await app.close();
  });

  it('searches findings in the database and keeps pagination totals aligned', async () => {
    const searched = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'missing', page: 1, limit: 10 })
      .expect(200);
    const searchedBody = searched.body as PaginatedFindings;
    expect(searchedBody.total).toBe(2);
    expect(searchedBody.items).toHaveLength(2);
    expect(
      searchedBody.items.every((finding) => finding.title.toLowerCase().includes('missing')),
    ).toBe(true);
    expect(searchedBody.items[0]).not.toHaveProperty('description');
    expect(searchedBody.items[0]).not.toHaveProperty('evidence');
    expect(searchedBody.items[0]).not.toHaveProperty('reproductionSteps');

    const uppercase = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'MISSING', page: 1, limit: 10 })
      .expect(200);
    expect((uppercase.body as PaginatedFindings).total).toBe(searchedBody.total);

    const paged = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'missing', page: 2, limit: 1 })
      .expect(200);
    const pagedBody = paged.body as PaginatedFindings;
    expect(pagedBody.total).toBe(2);
    expect(pagedBody.page).toBe(2);
    expect(pagedBody.items).toHaveLength(1);
  });

  it('combines search, severity and status filters', async () => {
    const filtered = await request(app.getHttpServer())
      .get('/findings')
      .query({
        scanId,
        view: 'summary',
        q: 'missing',
        severity: 'high',
        status: 'open',
        page: 1,
        limit: 10,
      })
      .expect(200);
    const body = filtered.body as PaginatedFindings;
    expect(body.total).toBe(1);
    expect(body.items[0]?.severity).toBe('high');
    expect(body.items[0]?.status).toBe('open');
  });

  it('matches displayed accessibility titles and discovered element URLs', async () => {
    const titled = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'Html has lang', page: 1, limit: 10 })
      .expect(200);
    expect((titled.body as PaginatedFindings).total).toBe(1);

    const byUrl = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'account/settings', page: 1, limit: 10 })
      .expect(200);
    const urlBody = byUrl.body as PaginatedFindings;
    expect(urlBody.total).toBe(1);
    expect(urlBody.items[0]?.affectedUrl).toContain('account/settings');
    expect(elementId.length).toBeGreaterThan(0);

    const byUrlUpper = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'ACCOUNT/SETTINGS', page: 1, limit: 10 })
      .expect(200);
    expect((byUrlUpper.body as PaginatedFindings).total).toBe(urlBody.total);

    const titledUpper = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId, view: 'summary', q: 'HTML HAS LANG', page: 1, limit: 10 })
      .expect(200);
    expect((titledUpper.body as PaginatedFindings).total).toBe(1);
  });

  it('returns available filter options for a scan', async () => {
    const response = await request(app.getHttpServer())
      .get('/findings/filter-options')
      .query({ scanId })
      .expect(200);
    expect(response.body).toEqual({
      severities: ['high', 'medium', 'low'],
      statuses: ['open', 'resolved'],
      modules: ['browser', 'accessibility', 'security'],
    });
  });
});
