// Try the conversation by typing. Needs only ANTHROPIC_API_KEY; texts are printed, not sent.
import { createInterface } from 'node:readline/promises';
import { GREETING } from './agent.js';
import { requireEnv } from './env.js';
import { localUrl, startLocal } from './local.js';
import { chatStarter } from './setup.js';

requireEnv('ANTHROPIC_API_KEY');
const send = async ({ body }) => console.log(`\n--- text message ---\n${body}\n--------------------`);
const conversation = chatStarter(`${localUrl}/damage/`)({ phone: '+18765550100', send });

// The board has to run here too, because requests are kept in this program's memory.
await new Promise((done) => {
  startLocal(
    () => { console.log(`Requests you make appear on the board: ${localUrl}/board/`); done(); },
    (err) => { console.log(`The board could not start (${err.code}). Is something else using that port?`); done(); },
  );
});

const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log(`Hotline: ${GREETING}\n(Press Ctrl+C to hang up.)`);
for (;;) {
  const line = (await rl.question('\nYou: ')).trim();
  if (!line) continue;
  process.stdout.write('Hotline: ');
  for await (const token of conversation.respond(line)) process.stdout.write(token);
  console.log();
}
