import { createServer } from 'node:http';
import twilio from 'twilio';
import { WebSocketServer } from 'ws';
import { Conversation, FALLBACK, GOODBYE, GREETING, KEYS, MENU, NOT_AGREED, ONE_MOMENT } from './agent.js';
import { HINTS, hintsFor, parishIn } from './hearing.js';
import { createTexter, E164 } from './sms.js';
import { forVoice } from './voice.js';
import { serveMap } from './web.js';

const MAX_BODY = 64 * 1024;
const MAX_CALL_MS = 10 * 60 * 1000; // the number is public, so one call cannot run up the bill
// perChar is a rough speaking time, so silence is counted from when we stop talking.
const SLOW_REPLY_MS = 2200; // then say something. Sooner, and most answers would begin with it
const SILENCE = { quietMs: 12 * 1000, afterGreetingMs: 7 * 1000, perChar: 70 };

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
    welcomeGreeting: forVoice(GREETING),
    language: 'en-US',
    transcriptionProvider: 'Deepgram',
    speechModel: 'flux', // judges from the words, not just a pause, whether the caller has finished
    interruptSensitivity: 'medium', // so rain, wind or a voice in the room is less likely to cut a reply off
    ignoreBackchannel: true,
    // echoPromptFiltering stays off: it drops words we have just said, and we ask callers to say yes or no.
    dtmfDetection: true,
    partialPrompts: true, // tells us the caller is still speaking
    hints: HINTS,
  });
  return response.toString();
}

export function createHotline({ client, model, host, authToken, send, stormStatus, quakeNews, shelterStatus, travel, incidents, points, requests, site, silence = SILENCE, slowReplyMs = SLOW_REPLY_MS }) {
  // Without a token anyone could sign a request, so the phone line is off.
  const signed = (req, url, params) =>
    Boolean(authToken) && twilio.validateRequest(authToken, req.headers['x-twilio-signature'] ?? '', url, params);

  const server = createServer(async (req, res) => {
    const reply = (status, type, body) => res.writeHead(status, { 'Content-Type': type }).end(body);
    try {
      if (req.method === 'GET' && req.url === '/health') return reply(200, 'text/plain', 'ok');
      if (await serveMap(req, res)) return undefined;
      if (await site?.(req, res)) return undefined;
      if (req.method !== 'POST' || !['/voice', '/ended'].includes(req.url)) return reply(404, 'text/plain', 'Not found');
      const params = await readForm(req);
      if (!signed(req, `https://${host}${req.url}`, params)) return reply(403, 'text/plain', 'Bad signature');
      if (req.url === '/voice') return reply(200, 'text/xml', buildTwiml(host));

      const end = new twilio.twiml.VoiceResponse();
      if (params.SessionStatus === 'failed') {
        console.error('Relay failed:', params.ErrorCode, params.ErrorMessage);
        end.say(forVoice(FALLBACK));
      } else if (params.HandoffData) {
        end.say(params.HandoffData.includes('not_agreed') ? `${NOT_AGREED} ${GOODBYE}` : GOODBYE);
      }
      end.hangup();
      return reply(200, 'text/xml', end.toString());
    } catch (err) {
      console.error('Request failed:', err.message);
      if (res.headersSent) return res.end();
      return reply(400, 'text/plain', 'Bad request');
    }
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/relay' || !signed(req, `wss://${host}/relay`, {})) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => handleCall(ws, { client, model, send, mapUrl: `https://${host}/damage/`, stormStatus, quakeNews, shelterStatus, travel, incidents, points, requests, silence, slowReplyMs }));
  });
  return server;
}

function handleCall(ws, { client, model, send, mapUrl, stormStatus, quakeNews, shelterStatus, travel, incidents, points, requests, silence, slowReplyMs }) {
  let conversation;
  let controller;
  let running = Promise.resolve();
  let quietTimer;
  let nudged = false;
  let waits = 0;
  let hinted = null; // the parish whose communities we listen for
  const post = (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
  const say = (token, last) => post({ type: 'text', token: forVoice(token), last });
  const end = (reason) => post({ type: 'end', handoffData: JSON.stringify({ reason, ...(conversation?.need && { request: 'not_agreed' }) }) });
  const callTimer = setTimeout(() => end('time_limit'), MAX_CALL_MS);

  // Ask once if the line goes quiet, then hang up.
  function waitForCaller(spokenChars = 0, quietMs = silence.quietMs) {
    clearTimeout(quietTimer);
    if (ws.readyState !== ws.OPEN) return;
    quietTimer = setTimeout(() => {
      if (nudged) return end('silence');
      nudged = true;
      const words = conversation.nudge();
      say(words, true);
      waitForCaller(words.length);
    }, quietMs + spokenChars * silence.perChar);
  }

  /** Once we know the parish, listen for its communities. */
  function listenFor(parish) {
    if (!parish || parish === hinted) return;
    hinted = parish;
    post({ type: 'hints', hints: hintsFor(parish) });
  }

  async function answer(text, signal) {
    const started = Date.now();
    let chars = 0;
    const slow = setTimeout(() => !signal.aborted && say(ONE_MOMENT[waits++ % ONE_MOMENT.length], false), slowReplyMs);
    try {
      for await (const token of conversation.respond(text, signal)) {
        clearTimeout(slow);
        if (signal.aborted) break;
        if (!chars) console.log(`First words after ${Date.now() - started} ms`);
        chars += token.length;
        say(token, false);
      }
    } finally {
      clearTimeout(slow);
    }
    if (signal.aborted) return;
    listenFor(conversation.lastSearch?.parish);
    say('', true);
    waitForCaller(chars);
  }

  function hear(text) {
    clearTimeout(quietTimer);
    nudged = false;
    listenFor(parishIn(text));
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    running = running.then(() => answer(text, signal)).catch((e) => console.error('Answer failed:', e.message));
  }

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'setup') {
      conversation = new Conversation({
        client,
        model,
        sendText: createTexter({ to: msg.from, send, shelterStatus, mapUrl }),
        stormStatus,
        quakeNews,
        shelterStatus,
        travel,
        incidents,
        points,
        requests,
        phone: E164.test(msg.from ?? '') ? msg.from : null,
      });
      stormStatus?.(); // fetch now, so the first question about news is not slow
      quakeNews?.();
      conversation.warmUp();
      waitForCaller(GREETING.length, silence.afterGreetingMs);
    } else if (!conversation) {
      if (msg.type === 'error') console.error('Relay error:', msg.description);
    } else if (msg.type === 'prompt' && !msg.last) {
      waitForCaller();
    } else if (msg.type === 'prompt' && msg.voicePrompt?.trim()) {
      hear(msg.voicePrompt);
    } else if (msg.type === 'dtmf' && KEYS[msg.digit]) {
      hear(KEYS[msg.digit]);
    } else if (msg.type === 'dtmf') {
      controller?.abort();
      say(MENU, true);
      waitForCaller(MENU.length);
    } else if (msg.type === 'interrupt') {
      controller?.abort();
      // If they cut off "Are you still there?", they did hear the reply before it.
      if (!nudged) running = running.then(() => conversation.noteInterrupt(msg.utteranceUntilInterrupt));
      waitForCaller();
    } else if (msg.type === 'error') {
      console.error('Relay error:', msg.description);
    }
  });
  ws.on('close', () => {
    clearTimeout(quietTimer);
    clearTimeout(callTimer);
    controller?.abort();
  });
  ws.on('error', (e) => console.error('Socket error:', e.message));
}
