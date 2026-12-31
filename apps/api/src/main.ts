import { NestFactory } from '@nestjs/core';
import { config as loadEnv } from 'dotenv';
import { AppModule } from './app.module.js';

loadEnv();

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3101);
  const host = process.env.HOST ?? 'localhost';
  await app.listen(port, host);
}

await bootstrap();
