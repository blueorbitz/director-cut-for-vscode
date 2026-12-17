// A tiny static server for the harness: repository root, plus /media/* from test/webview/.out/media.
// Binds 127.0.0.1 only. Run it by hand with `node scripts/webview-serve.mjs` to look at the harness.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mediaDir = path.join(root, 'test', 'webview', '.out', 'media');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.vtt': 'text/vtt; charset=utf-8',
  '.webm': 'video/webm',
  '.json': 'application/json',
  '.map': 'application/json'
};

export function startServer(port = 0) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const rel = decodeURIComponent(url.pathname);
    const base = rel.startsWith('/media/') ? mediaDir : root;
    const file = path.resolve(base, '.' + (rel.startsWith('/media/') ? rel.slice('/media'.length) : rel));
    if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : port}` });
    });
  });
}

if (process.argv[1]?.endsWith('webview-serve.mjs')) {
  const { url } = await startServer(Number(process.env.PORT ?? 4173));
  console.log(`harness: ${url}/webview/harness/index.html?theme=dark`);
}
