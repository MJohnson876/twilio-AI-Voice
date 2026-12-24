// Look at the web pages on this computer. Needs no accounts or keys, except to try the hotline by typing.
import { localUrl, startLocal } from './local.js';

startLocal(
  () => console.log(`Coordinator board: ${localUrl}/board/\nDamage map: ${localUrl}/damage/\nTry the hotline by typing: ${localUrl}/try/`),
  (err) => { console.error(`Could not start: ${err.message}`); process.exit(1); },
);
