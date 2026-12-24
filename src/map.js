// Look at the damage map on this computer. Needs no accounts or keys.
import { createServer } from 'node:http';
import { serveMap } from './web.js';

const port = process.env.PORT || 3000;
createServer(async (req, res) => {
  if (!(await serveMap(req, res))) res.writeHead(404).end('Not found');
}).listen(port, '127.0.0.1', () => console.log(`Damage map: http://localhost:${port}/damage/`));
