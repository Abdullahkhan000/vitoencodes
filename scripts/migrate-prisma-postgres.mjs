
import env from '@next/env';
import { Pool } from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

env.loadEnvConfig(process.cwd());

function prismaUrl() {
  const value = (
    process.env.PRISMA_DATABASE_URL_DIRECT ||
    process.env.PRISMA_DATABASE_URL
  )?.trim();

  if (!value) {
    throw new Error(
      'Configure PRISMA_DATABASE_URL_DIRECT or PRISMA_DATABASE_URL in .env.local'
    );
  }

  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error('Prisma database URL is invalid.');
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.pathname.slice(1)
  ) {
    throw new Error('Prisma database URL is incomplete.');
  }

  if (url.hostname.includes('-pooler.')) {
    throw new Error('A direct Prisma database URL is required; pooler rejected.');
  }

  return url.href;
}

export async function migrate() {
  const url = prismaUrl();

  const pool = new Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(861427)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS vito_schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const directory = new URL('../migrations/', import.meta.url);

    const files = (await readdir(directory))
      .filter((name) => name.endsWith('.sql'))
      .sort();

    const expectedMigrations = [
      '001_catalog.sql',
      '002_platform.sql',
      '003_newsletter.sql',
      '004_series.sql',
      '005_sync_outbox.sql',
    ];

    if (
      files.length !== expectedMigrations.length ||
      files.some((name, index) => name !== expectedMigrations[index])
    ) {
      throw new Error(
        'Unexpected migration files. Review the migrations directory before proceeding.'
      );
    }

    for (const name of files) {
      const sql = await readFile(new URL(name, directory), 'utf8');

      const checksum = createHash('sha256')
        .update(sql)
        .digest('hex');

      const existing = await client.query(
        'SELECT checksum FROM vito_schema_migrations WHERE name = $1',
        [name]
      );

      if (existing.rows.length) {
        if (existing.rows[0].checksum !== checksum) {
          throw new Error('An applied migration changed: ' + name);
        }

        console.log('Already applied:', name);
        continue;
      }

      // Existing databases must not silently skip an untracked old migration.
      if (name !== '005_sync_outbox.sql') {
        throw new Error(
          'Refusing to apply an untracked historical migration: ' + name
        );
      }

      await client.query(sql);

      await client.query(
        `INSERT INTO vito_schema_migrations (name, checksum)
         VALUES ($1, $2)`,
        [name, checksum]
      );

      console.log('Applied:', name);
    }

    await client.query('COMMIT');

    console.log('Prisma PostgreSQL schema is ready.');
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }

    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) ===
    fileURLToPath(pathToFileURL(process.argv[1]))
) {
  try {
    await migrate();
  } catch (error) {
    console.error(
      'Prisma migration failed (' +
        (error.code || 'configuration') +
        '): ' +
        error.message
    );

    process.exitCode = 1;
  }
}
