import { NestFactory } from '@nestjs/core';
import { config as loadEnv } from 'dotenv';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { readWebOrigins, requireLoopbackHost } from './common/local-access.js';

loadEnv();

async function bootstrap() {
  // Checked before the app starts, so a refused address never touches the database.
  const host = requireLoopbackHost(process.env.HOST);
  readWebOrigins();
  const app = await NestFactory.create(AppModule);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3101);
  await app.listen(port, host);
}

await bootstrap();
