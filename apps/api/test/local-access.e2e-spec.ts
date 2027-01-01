import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveRepoDataDir } from './recovery-test-env.js';

const API_ROOT = resolve(import.meta.dirname, '..');
const WEB_ORIGIN = 'http://localhost:3100';

describe('Local access (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves direct requests and requests from the frontend', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer()).get('/scans').set('Origin', WEB_ORIGIN).expect(200);
    await request(app.getHttpServer())
      .post('/applications')
      .set('Origin', WEB_ORIGIN)
      .set('X-Forwarded-Host', 'localhost:3100')
      .send({ name: 'Local access', baseUrl: 'https://example.com/local-access' })
      .expect(201);
  });

  it('refuses unexpected Host and Origin headers on every route', async () => {
    for (const path of ['/', '/health', '/scans', '/findings', '/not-a-route']) {
      await request(app.getHttpServer()).get(path).set('Host', 'attacker.example').expect(403);
      await request(app.getHttpServer())
        .get(path)
        .set('Origin', 'https://attacker.example')
        .expect(403);
      await request(app.getHttpServer())
        .get(path)
        .set('X-Forwarded-Host', 'attacker.example')
        .expect(403);
    }
  });

  it('sends security headers on successful, refused and missing routes', async () => {
    const server = app.getHttpServer();
    const responses = [
      await request(server).get('/health').expect(200),
      await request(server).get('/health').set('Origin', 'https://attacker.example').expect(403),
      await request(server).get('/not-a-route').expect(404),
    ];
    for (const { headers } of responses) {
      expect(headers['content-security-policy']).toContain("default-src 'none'");
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(headers['permissions-policy']).toContain('camera=()');
    }
  });

  it('stops a foreign website from changing data', async () => {
    const prisma = app.get(PrismaService);
    const before = await prisma.targetApplication.count();
    const response = await request(app.getHttpServer())
      .post('/applications')
      .set('Origin', 'https://attacker.example')
      .send({ name: 'Attack', baseUrl: 'https://example.com/attack' })
      .expect(403);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    await expect(prisma.targetApplication.count()).resolves.toBe(before);
  });

  it('refuses to start on a network address and leaves the data folder untouched', async () => {
    const { absolute: dataDir, databaseUrl } = resolveRepoDataDir('refused-host');
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: API_ROOT,
      env: {
        ...process.env,
        HOST: '0.0.0.0',
        PORT: '0',
        PREVUE_DATA_DIR: dataDir,
        DATABASE_URL: databaseUrl,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const timer = setTimeout(() => child.kill(), 30_000);
    const exitCode = await new Promise((done) => child.on('close', done));
    clearTimeout(timer);

    expect(exitCode).toBe(1);
    expect(output).toContain('HOST must be');
    expect(existsSync(dataDir)).toBe(false);
  });
});
