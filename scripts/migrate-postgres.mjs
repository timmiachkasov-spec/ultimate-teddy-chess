// PostgreSQL migrations are independent of the historical Sites/SQLite drizzle/.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const migrationDirectory = fileURLToPath(new URL('../db/migrations/postgres/', import.meta.url));
const MIGRATION_LOCK = '787788124409';

export async function migratePostgres({ pool, directory = migrationDirectory, log = console.log } = {}) {
  const ownPool = !pool;
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required before migrations can run.');
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10_000 });
  }
  let client;
  let locked = false;
  const applied = [];
  try {
    client = await pool.connect();
    await client.query("SET lock_timeout = '30s'");
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK]);
    locked = true;
    await client.query(`CREATE TABLE IF NOT EXISTS app_schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL, applied_at bigint NOT NULL
    )`);
    const files = (await readdir(directory)).filter(file => /^\d+_[A-Za-z0-9_-]+\.sql$/.test(file)).sort();
    if (!files.length) throw new Error('No PostgreSQL migration files were found.');
    const saved = new Map((await client.query('SELECT version, checksum FROM app_schema_migrations')).rows.map(row => [row.version, row.checksum]));
    for (const version of saved.keys()) {
      if (!files.includes(version)) throw new Error(`Applied migration ${version} is missing from this build.`);
    }
    for (const file of files) {
      const source = await readFile(path.join(directory, file), 'utf8');
      const checksum = createHash('sha256').update(source).digest('hex');
      if (saved.has(file)) {
        if (saved.get(file) !== checksum) throw new Error(`Applied migration ${file} was modified. Restore its original contents and append a new migration.`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(source);
        await client.query('INSERT INTO app_schema_migrations (version, checksum, applied_at) VALUES ($1, $2, $3)', [file, checksum, Date.now()]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
      applied.push(file);
      log(`Applied PostgreSQL migration ${file}`);
    }
    if (!applied.length) log('PostgreSQL schema is up to date.');
    return { applied, total: files.length };
  } finally {
    if (client) {
      if (locked) await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK]).catch(() => undefined);
      client.release();
    }
    if (ownPool) await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  migratePostgres().catch(error => {
    console.error('PostgreSQL migration failed:', error.message);
    process.exitCode = 1;
  });
}
