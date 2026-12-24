// The parts shared by the phone line, the typed chat and the web pages.
import Anthropic from '@anthropic-ai/sdk';
import { Conversation } from './agent.js';
import { demoEvent, model, stormFeed } from './env.js';
import { demoHelpPoints } from './helppoints.js';
import { createQuakeWatch } from './quakes.js';
import { createRequests, demoRequests } from './requests.js';
import { createTexter } from './sms.js';
import { createShelterStatus } from './status.js';
import { createStormWatch } from './storms.js';
import { createTravel, simulatedIncidents } from './travel.js';

export const requests = createRequests({ demo: demoEvent ? demoRequests : [] });

const stormStatus = createStormWatch({ url: stormFeed });
const quakeNews = createQuakeWatch();
const incidents = demoEvent ? simulatedIncidents : null;

export const services = {
  client: process.env.ANTHROPIC_API_KEY ? new Anthropic() : null,
  model,
  stormStatus,
  quakeNews,
  shelterStatus: createShelterStatus({ stormStatus, quakeNews, demoEvent }),
  travel: createTravel({ incidents }),
  incidents,
  points: demoEvent ? demoHelpPoints : null,
  requests,
};

/** Starts a typed conversation whose texts go to send instead of a phone. */
export const chatStarter = (mapUrl) => ({ phone, send }) => new Conversation({
  ...services,
  phone,
  sendText: createTexter({ to: phone, send, shelterStatus: services.shelterStatus, mapUrl }),
});
