import twilio from 'twilio';
import { createHotline } from './server.js';
import { chatStarter, requests, services } from './setup.js';
import { createSite, MIN_CODE } from './site.js';

const {
  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, ACCESS_CODE, PORT = 3000,
  RENDER_EXTERNAL_HOSTNAME, // Render sets this itself
} = process.env;
const PUBLIC_HOST = process.env.PUBLIC_HOST || RENDER_EXTERNAL_HOSTNAME;

if (ACCESS_CODE && ACCESS_CODE.length < MIN_CODE) {
  console.error(`ACCESS_CODE must have at least ${MIN_CODE} characters.`);
  process.exit(1);
}

// The web pages can be tried before there is a phone number or a Claude key.
const phoneReady = Boolean(services.client && TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM_NUMBER && PUBLIC_HOST);
const sms = phoneReady && twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);

createHotline({
  ...services,
  requests: ACCESS_CODE ? requests : null, // without a code nobody can open the board, so take no requests
  host: PUBLIC_HOST,
  authToken: phoneReady ? TWILIO_AUTH_TOKEN : null,
  site: createSite({ requests, startChat: services.client && chatStarter(`https://${PUBLIC_HOST}/damage/`), code: ACCESS_CODE }),
  send: ({ to, body }) => sms.messages.create({ to, from: TWILIO_FROM_NUMBER, body }),
}).listen(PORT, () => {
  console.log(`Listening on port ${PORT}`);
  console.log(`Phone line: ${phoneReady ? 'on' : 'off, until the Twilio settings, PUBLIC_HOST and ANTHROPIC_API_KEY are filled in'}`);
  console.log(`Typing page: ${services.client ? 'on' : 'off, until ANTHROPIC_API_KEY is filled in'}`);
  console.log(`Board and typing page sign-in: ${ACCESS_CODE ? 'on' : 'off, until ACCESS_CODE is filled in'}`);
});
