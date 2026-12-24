import { spawn, spawnSync } from 'node:child_process';
import { statSync, watch } from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const app = 'web/chaos';
const lock = statSync('web/package-lock.json');
const installed = statSync('web/node_modules/.package-lock.json', { throwIfNoEntry: false });
if (!installed || installed.mtimeMs < lock.mtimeMs) {
  const install = spawnSync('npm', ['--prefix', 'web', 'ci', '--no-audit', '--no-fund'], { stdio: 'inherit' });
  if (install.status !== 0) process.exit(install.status ?? 1);
}

const initial = spawnSync('bash', ['scripts/chaos-wasm.sh'], { stdio: 'inherit' });
if (initial.status !== 0) process.exit(initial.status ?? 1);

const { values } = parseArgs({ options: { host: { type: 'string' }, port: { type: 'string' } } });
const requireFromWeb = createRequire(new URL('../web/package.json', import.meta.url));
const { createServer } = await import(requireFromWeb.resolve('vite'));
const vite = await createServer({
  root: resolve(app),
  server: {
    host: values.host ?? '127.0.0.1',
    port: Number(values.port ?? 5173),
    strictPort: true,
    watch: { ignored: ['**/chaos/pkg/**'] },
  },
});
await vite.listen();
vite.printUrls();
let timer;
let building;
let pending = false;
const build = () => {
  if (building) {
    pending = true;
    return;
  }
  pending = false;
  const started = performance.now();
  building = spawn('bash', ['scripts/chaos-wasm.sh'], { stdio: 'inherit' });
  building.once('close', (code) => {
    console.log(`chaos wasm: ${((performance.now() - started) / 1000).toFixed(2)}s, exit ${code}`);
    building = undefined;
    if (code === 0) {
      for (const environment of Object.values(vite.environments)) environment.moduleGraph.invalidateAll();
      vite.ws.send({ type: 'full-reload' });
    }
    if (pending) build();
  });
};
const queueBuild = () => {
  clearTimeout(timer);
  timer = setTimeout(build, 75);
};
const watchers = [
  watch('crates/jj-chaos', { recursive: true }, queueBuild),
  watch('.', (_event, file) => {
    if (['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'].includes(file)) queueBuild();
  }),
];

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    watchers.forEach((watcher) => watcher.close());
    clearTimeout(timer);
    pending = false;
    building?.kill(signal);
    await vite.close();
  });
}
