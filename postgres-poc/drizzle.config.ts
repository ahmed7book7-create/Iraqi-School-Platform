import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'pgadmin',
    password: process.env.PGPASSWORD ?? 'pgadmin',
    database: process.env.PGDATABASE ?? 'school_platform_test',
    ssl: false,
  },
  verbose: true,
  strict: true,
});
