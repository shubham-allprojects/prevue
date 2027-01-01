import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';
import {
  ensureStorageDirectories,
  resolveSqliteDatabaseUrl,
} from './src/database/storage-paths.ts';

loadEnv();
ensureStorageDirectories();

const databaseUrl = resolveSqliteDatabaseUrl();
process.env.DATABASE_URL = databaseUrl;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: databaseUrl,
  },
});
