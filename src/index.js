import Anthropic from '@anthropic-ai/sdk';
import twilio from 'twilio';
import { model, requireEnv } from './env.js';
import { createHotline } from './server.js';

requireEnv('ANTHROPIC_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'PUBLIC_HOST');
const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, PUBLIC_HOST, PORT = 3000 } = process.env;
const sms = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);

createHotline({
  client: new Anthropic(),
  model,
  host: PUBLIC_HOST,
  authToken: TWILIO_AUTH_TOKEN,
  send: ({ to, body }) => sms.messages.create({ to, from: TWILIO_FROM_NUMBER, body }),
}).listen(PORT, () => console.log(`Hotline listening on port ${PORT}`));
