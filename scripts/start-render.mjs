import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
if (!process.env.RENDER) {
  for (const file of ['.env.local', '.env']) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}
process.env.NODE_ENV = 'production';
const port = Number(process.env.PORT ?? '10000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT must be a valid TCP port.');
  process.exit(1);
}
for (const name of ['DATABASE_URL', 'AUTH_SECRET']) {
  if (!process.env[name]) {
    console.error(`${name} must be configured before UTC can start.`);
    process.exit(1);
  }
}
if (!process.env.APP_ORIGIN && !process.env.RENDER_EXTERNAL_URL) {
  console.error('Set APP_ORIGIN to your public URL. Render supplies RENDER_EXTERNAL_URL automatically.');
  process.exit(1);
}
if (process.env.AUTH_SECRET.length < 32) {
  console.error('AUTH_SECRET must contain at least 32 random characters.');
  process.exit(1);
}

async function run(args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: root, env: process.env, stdio: 'inherit' });
    const terminate = () => child.kill('SIGTERM');
    const interrupt = () => child.kill('SIGINT');
    process.once('SIGTERM', terminate);
    process.once('SIGINT', interrupt);
    child.once('error', () => {
      console.error('UTC could not start a required process.');
      resolve(1);
    });
    child.once('close', (code, signal) => {
      process.removeListener('SIGTERM', terminate);
      process.removeListener('SIGINT', interrupt);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

// Every instance uses the database's migration lock; migrations are transactional.
const migrated = await run([path.join(root, 'scripts/migrate-postgres.mjs')]);
if (migrated !== 0) process.exit(migrated);
const exited = await run([
  path.join(root, 'node_modules/next/dist/bin/next'), 'start',
  '--hostname', '0.0.0.0', '--port', String(port),
]);
process.exit(exited);
