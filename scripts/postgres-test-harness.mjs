// Runs the actual production application against a disposable local PostgreSQL
// database. There is no test identity route, mock auth header, or hosted DB access.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migratePostgres } from './migrate-postgres.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function availablePort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

export async function startPostgresTestApp(label = 'api') {
  if (!process.env.TEST_POSTGRES_URL) throw new Error('TEST_POSTGRES_URL must point to an isolated local PostgreSQL server.');
  const connection = new URL(process.env.TEST_POSTGRES_URL);
  if (!['postgres:', 'postgresql:'].includes(connection.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(connection.hostname)) {
    throw new Error('Integration tests refuse non-local PostgreSQL connections.');
  }
  await access(path.join(root, '.next', 'BUILD_ID')).catch(() => {
    throw new Error('Build the production Next.js application before running integration tests.');
  });
  const databaseName = `utc_it_${String(label).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'api'}_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: connection.href, max: 2, connectionTimeoutMillis: 10_000 });
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  const databaseUrl = new URL(connection);
  databaseUrl.pathname = `/${databaseName}`;
  const pool = new pg.Pool({ connectionString: databaseUrl.href, max: 10, connectionTimeoutMillis: 10_000 });
  const port = await availablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const authSecret = randomBytes(48).toString('base64url');
  let app = null;
  let appExit = null;
  let output = '';
  let closed = false;
  const secrets = [authSecret, databaseUrl.href, connection.href];
  const sanitizedOutput = () => secrets.reduce((value, secret) => value.replaceAll(secret, '[redacted]'), output);

  async function stop() {
    if (!app) return;
    const child = app;
    app = null;
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
      const exited = await Promise.race([appExit.then(() => true), delay(3000).then(() => false)]);
      if (!exited) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
        await appExit;
      }
    }
  }

  async function start() {
    output = '';
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'start-render.mjs')], {
      cwd: root,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, RENDER: 'true', NODE_ENV: 'production', DATABASE_URL: databaseUrl.href,
        AUTH_SECRET: authSecret, APP_ORIGIN: baseUrl, PORT: String(port), NEXT_TELEMETRY_DISABLED: '1' },
    });
    app = child;
    appExit = new Promise(resolve => child.once('close', resolve));
    const capture = chunk => { output = (output + chunk.toString()).slice(-40_000); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    let launchError;
    child.once('error', error => { launchError = error; });
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (launchError || child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`The isolated production app did not start. ${sanitizedOutput()}`);
      }
      try {
        const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (response.ok && (await response.json()).status === 'ok') return;
      } catch { /* Wait briefly for the bounded startup probe. */ }
      await delay(100);
    }
    throw new Error(`Timed out starting the isolated production app. ${sanitizedOutput()}`);
  }

  async function cleanup() {
    if (closed) return;
    closed = true;
    try { await stop(); }
    finally {
      await pool.end();
      try { await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`); }
      finally { await admin.end(); }
    }
  }

  try {
    await migratePostgres({ pool, log: () => undefined });
    await start();
  } catch (error) {
    await cleanup();
    throw error;
  }

  return {
    pool, baseUrl, authSecret,
    async restart() { await stop(); await start(); },
    cleanup,
    logs: sanitizedOutput,
  };
}
