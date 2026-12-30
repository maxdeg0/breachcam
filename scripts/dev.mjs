// Dev runner: starts the API/WS server (tsx watch) and the Vite dev server together.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = (name) => fileURLToPath(new URL(`../node_modules/.bin/${name}`, import.meta.url));
const procs = [];

function shutdown() {
  for (const p of procs) {
    try {
      p.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

function run(name, args) {
  const p = spawn(bin(name), args, { stdio: 'inherit' });
  procs.push(p);
  p.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[dev] ${name} exited with code ${code}`);
      shutdown();
    }
  });
}

run('tsx', ['watch', 'server/index.ts']);
run('vite', []);
