// Shows the web pages on this computer only, so they need no access code.
import { createServer } from 'node:http';
import { chatStarter, requests, services } from './setup.js';
import { createSite } from './site.js';
import { serveMap } from './web.js';

const port = process.env.PORT || 3000;
export const localUrl = `http://localhost:${port}`;

export function startLocal(onListening, onError) {
  const site = createSite({ requests, startChat: services.client && chatStarter(`${localUrl}/damage/`), open: true });
  createServer(async (req, res) => {
    try {
      // Another website could point its own name at this computer, so answer only to ours.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) res.writeHead(403).end('Forbidden');
      else if (!(await serveMap(req, res)) && !(await site(req, res))) res.writeHead(404).end('Not found');
    } catch (err) {
      console.error('Request failed:', err.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  }).on('error', onError).listen(port, '127.0.0.1', onListening);
}
