// Serves the damage map at /damage/. Only the files listed here can be read.
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp' };

const files = new Map([
  ['', join(WEB, 'index.html')],
  ['damage.json', fileURLToPath(new URL('../data/damage.json', import.meta.url))],
]);
for (const entry of readdirSync(WEB, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name);
  if (entry.isFile() && TYPES[extname(path)]) files.set(path.slice(WEB.length).replaceAll('\\', '/'), path);
}
const leaflet = dirname(createRequire(import.meta.url).resolve('leaflet/dist/leaflet.css'));
for (const name of ['leaflet.js', 'leaflet.css']) files.set(`leaflet/${name}`, join(leaflet, name));

/** Answers a request for the map, or returns false if the address is not part of it. */
export async function serveMap(req, res) {
  const path = req.url.split('?')[0];
  if (req.method !== 'GET' || (path !== '/damage' && !path.startsWith('/damage/'))) return false;
  if (path === '/damage') {
    res.writeHead(301, { Location: '/damage/' }).end();
    return true;
  }
  const file = files.get(path.slice('/damage/'.length));
  if (!file) return false;
  const body = await readFile(file);
  const picture = extname(file) === '.webp';
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)],
    'Cache-Control': `public, max-age=${picture ? 86400 : 300}`,
    'X-Content-Type-Options': 'nosniff',
  }).end(body);
  return true;
}
