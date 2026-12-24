import { createServer } from 'node:http';
import twilio from 'twilio';
import { WebSocketServer } from 'ws';
import { Conversation, FALLBACK, GREETING } from './agent.js';
import { PARISHES } from './data.js';
import { createTexter } from './sms.js';

const MAX_BODY = 64 * 1024;

async function readForm(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error('Body too large');
  }
  return Object.fromEntries(new URLSearchParams(body));
}

export function buildTwiml(host) {
  const response = new twilio.twiml.VoiceResponse();
  response.connect({ action: `https://${host}/ended` }).conversationRelay({
    url: `wss://${host}/relay`,
    welcomeGreeting: GREETING,
    language: 'en-US',
    ignoreBackchannel: true,
    hints: ['ODPEM', ...PARISHES].join(','),
  });
  return response.toString();
}

export function createHotline({ client, model, host, authToken, send }) {
  const signed = (req, url, params) =>
    twilio.validateRequest(authToken, req.headers['x-twilio-signature'] ?? '', url, params);

  const server = createServer(async (req, res) => {
    const reply = (status, type, body) => res.writeHead(status, { 'Content-Type': type }).end(body);
    try {
      if (req.method === 'GET' && req.url === '/health') return reply(200, 'text/plain', 'ok');
      if (req.method !== 'POST' || !['/voice', '/ended'].includes(req.url)) return reply(404, 'text/plain', 'Not found');
      const params = await readForm(req);
      if (!signed(req, `https://${host}${req.url}`, params)) return reply(403, 'text/plain', 'Bad signature');
      if (req.url === '/voice') return reply(200, 'text/xml', buildTwiml(host));

      const end = new twilio.twiml.VoiceResponse();
      if (params.SessionStatus === 'failed') {
        console.error('Relay failed:', params.ErrorCode, params.ErrorMessage);
        end.say(FALLBACK);
      }
      end.hangup();
      return reply(200, 'text/xml', end.toString());
    } catch (err) {
      console.error('Request failed:', err.message);
      return reply(400, 'text/plain', 'Bad request');
    }
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/relay' || !signed(req, `wss://${host}/relay`, {})) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => handleCall(ws, { client, model, send }));
  });
  return server;
}

function handleCall(ws, { client, model, send }) {
  let conversation;
  let controller;
  let running = Promise.resolve();
  const say = (token, last) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ type: 'text', token, last }));

  async function answer(text, signal) {
    for await (const token of conversation.respond(text, signal)) {
      if (signal.aborted) break;
      say(token, false);
    }
    if (!signal.aborted) say('', true);
  }

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'setup') {
      conversation = new Conversation({ client, model, sendText: createTexter({ to: msg.from, send }) });
    } else if (msg.type === 'prompt' && msg.last && msg.voicePrompt?.trim() && conversation) {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      running = running.then(() => answer(msg.voicePrompt, signal)).catch((e) => console.error('Answer failed:', e.message));
    } else if (msg.type === 'interrupt' && conversation) {
      controller?.abort();
      running = running.then(() => conversation.noteInterrupt(msg.utteranceUntilInterrupt));
    } else if (msg.type === 'error') {
      console.error('Relay error:', msg.description);
    }
  });
  ws.on('close', () => controller?.abort());
  ws.on('error', (e) => console.error('Socket error:', e.message));
}
