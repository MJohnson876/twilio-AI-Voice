// The web pages: a start page, a page to try the hotline by typing, and the coordinator board.
// The pages hold no data. Everything they load needs the access code, unless open is true.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GREETING } from './agent.js';
import { NEEDS, TEAMS, VULNERABLE } from './requests.js';

const file = (name) => fileURLToPath(new URL(`../site/${name}`, import.meta.url));
const HTML = 'text/html; charset=utf-8';
const PAGES = new Map([
  ['/', ['home.html', HTML]],
  ['/login/', ['login.html', HTML]],
  ['/try/', ['try.html', HTML]],
  ['/board/', ['board.html', HTML]],
  ['/site/site.css', ['site.css', 'text/css']],
  ['/site/login.js', ['login.js', 'text/javascript']],
  ['/site/try.js', ['try.js', 'text/javascript']],
  ['/site/board.js', ['board.js', 'text/javascript']],
  ['/site/island.json', ['island.json', 'application/json']],
]);
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const COOKIE = 'hotline_session';
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 200;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_WRONG_CODES = 30; // from everyone together, in one window
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGE = 300;
const MAX_BODY = 4096;
export const MIN_CODE = 12;

const digest = (s) => createHash('sha256').update(String(s)).digest();

/** Counts events, and says whether there is room for one more in the current stretch of time. */
function counter(max, ms) {
  let since = 0;
  let count = 0;
  const refresh = () => { if (Date.now() - since >= ms) { since = Date.now(); count = 0; } };
  return { full: () => { refresh(); return count >= max; }, add: () => { refresh(); count += 1; } };
}

async function readJson(req) {
  // Another site's form cannot send this type, so it cannot act for someone who is signed in.
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return null;
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) return null;
  }
  try {
    const value = JSON.parse(body);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/**
 * startChat({ phone, sendText }) gives a Conversation, or is null without a Claude key.
 * code is the access code. open skips it, and is only for a server that no other computer can reach.
 */
export function createSite({ requests, startChat, code, open = false, maxMessagesPerDay = 300 }) {
  const sessions = new Map(); // token -> { until, chat }
  const wrongCodes = counter(MAX_WRONG_CODES, WINDOW_MS);
  const messages = counter(maxMessagesPerDay, DAY_MS); // each one spends Claude credit
  const local = { until: Infinity };

  function sessionOf(req) {
    if (open) return local;
    const token = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const session = token && sessions.get(token);
    return session && session.until > Date.now() ? session : null;
  }

  function signIn(given) {
    if (wrongCodes.full()) return { status: 429, body: { error: 'too_many_tries' } };
    if (!timingSafeEqual(digest(given), digest(code))) {
      wrongCodes.add();
      return { status: 403, body: { error: 'wrong_code' } };
    }
    for (const [token, { until }] of sessions) if (until <= Date.now()) sessions.delete(token);
    if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    const token = randomBytes(32).toString('hex');
    sessions.set(token, { until: Date.now() + SESSION_MS });
    return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_MS / 1000}` } };
  }

  function newChat(session) {
    const texts = [];
    const phone = `+1876555${String(randomInt(150, 200)).padStart(4, '0')}`; // reserved for fiction
    session.chat = { texts, conversation: startChat({ phone, send: async ({ body }) => { texts.push(body); } }), busy: false };
    return { greeting: GREETING, phone_ending: phone.slice(-4) };
  }

  async function say(session, spoken) {
    const { chat } = session;
    if (!chat) return { status: 409, body: { error: 'no_call' } };
    if (chat.busy) return { status: 409, body: { error: 'still_answering' } };
    if (typeof spoken !== 'string' || !spoken.trim() || spoken.length > MAX_MESSAGE) return { status: 400, body: { error: 'bad_message' } };
    if (messages.full()) return { status: 429, body: { error: 'daily_limit' } };
    messages.add();
    chat.busy = true;
    try {
      let reply = '';
      for await (const words of chat.conversation.respond(spoken.trim())) reply += words;
      return { status: 200, body: { reply: reply.trim(), texts: chat.texts.splice(0) } };
    } finally {
      chat.busy = false;
    }
  }

  async function api(req, path) {
    if (path === '/api/login' && req.method === 'POST') {
      if (open) return { status: 200, body: { ok: true } };
      if (!code) return { status: 503, body: { error: 'not_set_up' } };
      return signIn((await readJson(req))?.code ?? '');
    }
    const session = sessionOf(req);
    if (!session) return { status: 401, body: { error: 'sign_in' } };
    if (path === '/api/requests' && req.method === 'GET') return { status: 200, body: { requests: requests.list(), teams: TEAMS, needs: NEEDS, vulnerable: VULNERABLE, now: Date.now() } };
    if (req.method !== 'POST') return null;
    const body = await readJson(req);
    if (!body) return { status: 400, body: { error: 'bad_request' } };
    if (path === '/api/requests') {
      const result = requests.change(body.id, body.action, body.team);
      return { status: result.ok ? 200 : result.reason === 'already_changed' ? 409 : 400, body: result };
    }
    if (path.startsWith('/api/call/') && !startChat) return { status: 503, body: { error: 'no_claude_key' } };
    if (path === '/api/call/start') return { status: 200, body: newChat(session) };
    if (path === '/api/call/say') return say(session, body.text);
    return null;
  }

  /** Answers a request for these pages, or returns false if the address is not one of them. */
  return async (req, res) => {
    const path = req.url.split('?')[0];
    if (path.startsWith('/api/')) {
      const answer = await api(req, path);
      if (!answer) return false;
      res.writeHead(answer.status, { ...HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...answer.headers }).end(JSON.stringify(answer.body));
      return true;
    }
    if (req.method !== 'GET') return false;
    if (path !== '/' && PAGES.has(`${path}/`)) {
      res.writeHead(302, { Location: `${path}/` }).end();
      return true;
    }
    const page = PAGES.get(path);
    if (!page) return false;
    const body = await readFile(file(page[0]));
    res.writeHead(200, { ...HEADERS, 'Content-Type': page[1], 'Cache-Control': 'no-cache' }).end(body);
    return true;
  };
}
