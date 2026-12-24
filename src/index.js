import Anthropic from '@anthropic-ai/sdk';
import twilio from 'twilio';
import { demoEvent, model, requireEnv, stormFeed } from './env.js';
import { createHotline } from './server.js';
import { createShelterStatus } from './status.js';
import { createStormWatch } from './storms.js';
import { createTravel, simulatedIncidents } from './travel.js';

requireEnv('ANTHROPIC_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'PUBLIC_HOST');
const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, PUBLIC_HOST, PORT = 3000 } = process.env;
const sms = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);

const incidents = demoEvent ? simulatedIncidents : null;
const stormStatus = createStormWatch({ url: stormFeed });

createHotline({
  client: new Anthropic(),
  model,
  host: PUBLIC_HOST,
  authToken: TWILIO_AUTH_TOKEN,
  stormStatus,
  shelterStatus: createShelterStatus({ stormStatus, demoEvent }),
  travel: createTravel({ incidents }),
  incidents,
  send: ({ to, body }) => sms.messages.create({ to, from: TWILIO_FROM_NUMBER, body }),
}).listen(PORT, () => console.log(`Hotline listening on port ${PORT}`));
