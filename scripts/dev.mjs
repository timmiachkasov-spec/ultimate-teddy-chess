import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Accept the preview host's common --host/--strictPort flags as well as Next's flags.
const args = process.argv.slice(2).flatMap(argument => {
  if (argument === '--strictPort') return [];
  if (argument === '--host') return ['--hostname'];
  if (argument.startsWith('--host=')) return [argument.replace('--host=', '--hostname=')];
  return [argument];
});
if (!args.some(argument => argument === '--hostname' || argument.startsWith('--hostname='))) {
  args.push('--hostname', '0.0.0.0');
}
const child = spawn(process.execPath, [fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url)), 'dev', ...args], {
  stdio: 'inherit', env: process.env,
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.once('error', error => { console.error('Unable to start Next.js:', error.message); process.exitCode = 1; });
child.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
