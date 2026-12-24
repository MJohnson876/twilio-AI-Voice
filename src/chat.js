// Try the conversation by typing. Needs only ANTHROPIC_API_KEY; texts are printed, not sent.
import { createInterface } from 'node:readline/promises';
import Anthropic from '@anthropic-ai/sdk';
import { Conversation, GREETING } from './agent.js';
import { demoEvent, model, requireEnv, stormFeed } from './env.js';
import { createTexter } from './sms.js';
import { createShelterStatus } from './status.js';
import { createStormWatch } from './storms.js';
import { createTravel, simulatedIncidents } from './travel.js';

requireEnv('ANTHROPIC_API_KEY');
const send = async ({ body }) => console.log(`\n--- text message ---\n${body}\n--------------------`);
const incidents = demoEvent ? simulatedIncidents : null;
const stormStatus = createStormWatch({ url: stormFeed });
const shelterStatus = createShelterStatus({ stormStatus, demoEvent });
const conversation = new Conversation({
  client: new Anthropic(),
  model,
  sendText: createTexter({ to: '+18765550100', send, shelterStatus, mapUrl: 'http://localhost:3000/damage/' }),
  stormStatus,
  shelterStatus,
  travel: createTravel({ incidents }),
  incidents,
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
