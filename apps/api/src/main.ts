import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { config as loadEnv } from 'dotenv';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { readWebOrigins, requireLoopbackHost } from './common/local-access.js';
import { describeFailure } from './scans/scan-failure.js';
import { ScanRetentionService } from './scans/scan-retention.service.js';
import { ScansService } from './scans/scans.service.js';

loadEnv();

async function bootstrap() {
  // Checked before the app starts, so a refused address never touches the database.
  const host = requireLoopbackHost(process.env.HOST);
  readWebOrigins();
  const app = await NestFactory.create(AppModule, {
    // Open requests are closed once scans have stopped, so they cannot hold up shutdown.
    forceCloseConnections: true,
  });
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3101);
  try {
    await app.listen(port, host);
  } catch (error) {
    new Logger('Startup').error(`Prevue could not start, and no scans were changed. ${describeFailure(error)}`);
    await app.close().catch(() => undefined);
    process.exit(1);
  }

  // By now this process owns both the data folder and the port, so it may take over interrupted scans.
  await app.get(ScansService).startRecovery();
  app.get(ScanRetentionService).startCleanup();
}

await bootstrap();
