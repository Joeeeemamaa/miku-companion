// Tiny static file server (no dependencies): node serve.mjs [port]
// Used by start.bat when Node is installed; python's http.server drops connections on the big model textures.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleCharacters } from './creator-api.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = +process.argv[2] || 8000;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.moc3': 'application/octet-stream',
};

// ---- personal data (API key, memories): kept in ./data/*.json next to the app, never served as static files
const dataDir = path.join(root, 'data');
const keyOk = (k) => /^[A-Za-z0-9._-]{1,120}$/.test(k);
const sameOrigin = (req) => { const o = req.headers.origin; return !o || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o); };
async function api(req, res, p) {
  const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (!sameOrigin(req)) return reply(403, { error: 'forbidden' });
  if (await handleCharacters(req, res, p, root)) return;
  if (p.startsWith('/api/store')) fs.mkdirSync(dataDir, { recursive: true });
  if (req.method === 'GET' && p === '/api/store') {
    const out = {};
    for (const f of fs.readdirSync(dataDir)) {
      if (!f.endsWith('.json')) continue;
      try { out[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')); } catch { /* skip a damaged file */ }
    }
    return reply(200, out);
  }
  if (req.method === 'GET' && p === '/api/list') {   // picture packs: the image files under a folder of this project
    const dir = path.resolve(root, (new URL(req.url, 'http://x').searchParams.get('dir') || '').replace(/^\/+/, ''));
    if (!dir.startsWith(root + path.sep) || /^[\\/]data([\\/]|$)/i.test(dir.slice(root.length)) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return reply(404, { error: 'no such folder' });
    const out = [];
    const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + '/'); else if (/\.(png|webp|jpe?g|gif|avif)$/i.test(e.name)) out.push(rel + e.name); } };
    walk(dir, '');
    return reply(200, out);
  }
  const m = p.match(/^\/api\/store\/([^/]+)$/);
  if (req.method === 'PUT' && m && keyOk(m[1])) {
    let body = '';
    for await (const d of req) { body += d; if (body.length > 20e6) return reply(413, { error: 'too big' }); }
    try { JSON.parse(body); } catch { return reply(400, { error: 'bad json' }); }
    const file = path.join(dataDir, m[1] + '.json');
    fs.writeFileSync(file + '.tmp', body); fs.renameSync(file + '.tmp', file);   // atomic: a crash can't leave half a file
    return reply(200, { ok: true });
  }
  reply(404, { error: 'not found' });
}

http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  if (p.startsWith('/api/')) return api(req, res, p).catch((e) => { res.writeHead(500); res.end(String(e.message)); });
  if (p.endsWith('/')) p += 'index.html';
  if (/^\/data(\/|$)/i.test(p)) { res.writeHead(404); return res.end('not found'); }
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': fs.statSync(file).size, 'cache-control': 'no-cache' });
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`Serving ${root} at http://localhost:${port}`));
