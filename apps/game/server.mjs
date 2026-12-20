import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { assetWorker } from './asset-worker.mjs';
import { characterRequest, characterStore } from './character-store.mjs';
import modules from '../../engine/modules.json' with { type: 'json' };

const root = fileURLToPath(new URL('../../', import.meta.url));
const shared = new Map(modules.map((name) => ['/' + name, name]));
let worker;
let saves;
function characters() {
  // Test servers use an ephemeral port and must never touch the player's database.
  return (saves ??= characterStore(port === 0 ? ':memory:' : undefined));
}
function assets() {
  if (!worker || worker.stopped) worker = assetWorker();
  return worker;
}
const types = {
  js: 'text/javascript',
  html: 'text/html',
  webp: 'image/webp',
  css: 'text/css',
  json: 'application/json',
  bin: 'application/octet-stream',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
};
export const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/api/characters') return characterRequest(req, res, characters);
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405);
    res.end();
    return;
  }
  // There is intentionally no file-system fallback for /data.
  const asset = /^\/data\/([a-zA-Z0-9_-]{1,100}\.(json|bin|webp|mp3|ogg))$/.exec(path);
  if (asset) {
    assets().send(asset[1], types[asset[2]], req.method === 'HEAD', res);
    return;
  }
  const relative =
    shared.get(path) ??
    (path === '/'
      ? 'apps/game/public/index.html'
      : /^\/three\/three\.(module|core)\.js$/.test(path)
        ? 'node_modules/three/build/' + path.slice(7)
        : /^\/[a-zA-Z0-9_-]+\.(?:html|js|css)$/.test(path)
          ? 'apps/game/public' + path
          : null);
  const file = relative && join(root, relative);
  if (!file || !existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': types[file.split('.').pop()],
    'Content-Length': statSync(file).size,
    'Cache-Control': 'no-cache',
  });
  createReadStream(file).pipe(res);
});
server.once('close', () => {
  worker?.stop();
  saves?.close();
});
const port = Number(process.env.PORT || 5188);
function ready(port) {
  const url = 'http://127.0.0.1:' + port;
  console.log('Goldshire  ' + url);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    spawn('explorer.exe', [url], { stdio: 'ignore', windowsHide: true }).unref();
  }
}
server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE') {
    const home = await fetch('http://127.0.0.1:' + port, {
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    })
      .then((res) => res.text())
      .catch(() => '');
    if (home.includes('<title>闪金镇 · 艾尔文森林</title>')) return ready(port);
  }
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  assets();
  ready(server.address().port);
});
