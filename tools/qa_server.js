// NEON DODGE — tiny static file server for local QA (no dependencies).
// Serves the project root; /sdk.js is replaced with the QA mock when mock=true.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function startServer({ mock = true, root = ROOT } = {}) {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '/sdk.js') {
        if (mock) {
          const f = path.join(__dirname, 'qa', 'sdk_mock.js');
          res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
          res.end(fs.readFileSync(f));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('sdk.js is not available offline');
        return;
      }
      if (pathname === '/') pathname = '/index.html';
      const filePath = path.normalize(path.join(root, pathname));
      if (!filePath.startsWith(root)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(filePath));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('server error');
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        server,
        port,
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// CLI: `node tools/qa_server.js [port] [--offline]` serves the game locally for manual testing.
if (process.argv[1] && path.resolve(process.argv[1]) === path.join(__dirname, 'qa_server.js')) {
  const args = process.argv.slice(2);
  const portArg = Number(args.find((a) => /^\d+$/.test(a)));
  const offline = args.includes('--offline');
  http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/sdk.js') {
      if (!offline) {
        res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(path.join(__dirname, 'qa', 'sdk_mock.js')));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('sdk.js is not available offline');
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const filePath = path.normalize(path.join(ROOT, pathname));
    if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(filePath));
  }).listen(portArg || 8080, '127.0.0.1', () => {
    console.log(`NEON DODGE dev server: http://127.0.0.1:${portArg || 8080}/?qa=1  (${offline ? 'offline, no mock SDK' : 'mock SDK enabled'})`);
  });
}
