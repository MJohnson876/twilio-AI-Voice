import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import twilio from 'twilio';
import WebSocket from 'ws';
import { Conversation, FALLBACK } from '../src/agent.js';
import { findShelters, matchParish, PARISHES, shelterData } from '../src/data.js';
import { createHotline } from '../src/server.js';
import { buildText, createTexter } from '../src/sms.js';
import { createShelterStatus, simulatedStatus } from '../src/status.js';
import { createStormWatch, LIVE_FEED } from '../src/storms.js';

// A stand-in for the Claude client that plays back scripted replies.
function fakeClient(script) {
  const requests = [];
  return {
    requests,
    messages: {
      stream(params, { signal } = {}) {
        requests.push(structuredClone(params));
        const step = script.shift();
        if (step instanceof Error) throw step;
        const content = [];
        if (step.text) content.push({ type: 'text', text: step.text });
        if (step.tool) content.push({ type: 'tool_use', id: `t${requests.length}`, name: step.tool, input: step.input });
        return {
          async *[Symbol.asyncIterator]() {
            for (const word of (step.text ?? '').match(/\S+\s*/g) ?? []) {
              if (step.slow) await new Promise((r) => setTimeout(r, 20));
              if (signal?.aborted) throw new Error('aborted');
              yield { type: 'content_block_delta', delta: { type: 'text_delta', text: word } };
            }
          },
          finalMessage: async () => ({ content, stop_reason: step.tool ? 'tool_use' : 'end_turn' }),
        };
      },
    },
  };
}
const collect = async (gen) => {
  let out = '';
  for await (const t of gen) out += t;
  return out;
};
const talk = (script, sendText = async () => ({ ok: true })) => {
  const client = fakeClient(script);
  return { client, c: new Conversation({ client, model: 'test', sendText }) };
};
const alternates = (history) => history.every((m, i) => m.role === (i % 2 ? 'assistant' : 'user'));

test('parish names match however they are written', () => {
  assert.equal(matchParish('saint elizabeth'), 'St. Elizabeth');
  assert.equal(matchParish('St Ann parish'), 'St. Ann');
  assert.equal(matchParish('Miami'), null);
});

test('every parish has shelters from the official list, each with its own id', () => {
  assert.equal(shelterData.sample, false);
  assert.equal(new Set(shelterData.shelters.map((s) => s.id)).size, shelterData.shelters.length);
  for (const parish of PARISHES) assert.ok(findShelters(parish).total_in_parish >= 27, parish);
});

test('shelters are matched by community, town or near spelling', () => {
  const names = (...args) => findShelters(...args).shelters.map((s) => s.name);
  assert.deepEqual(names('St Elizabeth', 'black river'), ['Black River High School']);
  assert.deepEqual(names('St. Elizabeth', 'Mount Osborn'), ['Mt. Osborn All Age School']);
  assert.ok(names('Kingston', 'Half Way Tree').length && names('St. Andrew', 'Half Way Tree').length);
  const portmore = findShelters('St. Catherine', 'Portmore');
  assert.deepEqual([portmore.shelters, portmore.next_step], [[], 'ask_for_neighbourhood']);
  assert.ok(portmore.neighbourhoods.length > 1);
  assert.equal(findShelters('St. Catherine', 'Portmore', { anyMatch: true }).shelters.length, 3);
  assert.equal(findShelters('Portland', 'Port Antonia').shelters[0].spelling_differs, true);
});

test('no shelter is offered when the community is missing, unknown or in another parish', () => {
  assert.equal(findShelters('Miami').error, 'unknown_parish');
  assert.equal(findShelters('Portland').next_step, 'ask_for_community');
  const wrongParish = findShelters('Kingston', 'Black River');
  assert.deepEqual([wrongParish.shelters, wrongParish.same_name_in_other_parishes], [[], ['St. Elizabeth']]);
});

test('texts come from our records and mark sample data', () => {
  const { id } = findShelters('St. Elizabeth', 'Black River').shelters[0];
  const body = buildText({ topic: 'shelters', shelter_ids: [id, 'invented'] });
  assert.match(body, /^Black River High School, 80 High Street/);
  assert.doesNotMatch(body, /TEST ONLY/);
  assert.equal(buildText({ topic: 'shelters', shelter_ids: ['invented'] }), null);
  assert.match(buildText({ topic: 'shelters', shelter_ids: [id] }, { data: { ...shelterData, sample: true } }), /TEST ONLY/);
});

test('texts are limited per call and need a real caller number', async () => {
  const sent = [];
  const text = createTexter({ to: '+18765550100', send: async (m) => sent.push(m) });
  for (let i = 0; i < 5; i += 1) await text({ topic: 'kit' });
  assert.equal(sent.length, 3);
  assert.equal((await createTexter({ to: 'anonymous', send: async () => {} })({ topic: 'kit' })).reason, 'caller_number_hidden');
});

test('a failed text is reported as failed', async () => {
  const text = createTexter({ to: '+18765550100', send: async () => { throw new Error('no route'); } });
  assert.deepEqual(await text({ topic: 'kit' }), { ok: false, reason: 'send_failed' });
});

test('the agent looks up shelters, then answers', async () => {
  const { client, c } = talk([
    { text: 'One moment.', tool: 'find_shelters', input: { parish: 'St. Elizabeth', community: 'Black River' } },
    { text: 'I found one.' },
  ]);
  assert.equal(await collect(c.respond('I am in St Bess')), 'One moment. I found one.');
  assert.match(client.requests[1].messages.at(-1).content[0].content, /Black River High School/);
  assert.ok(alternates(c.history));
});

test('a model failure still gives the caller emergency numbers', async () => {
  const { c } = talk([new Error('overloaded'), { text: 'Back again.' }]);
  assert.equal(await collect(c.respond('help')), FALLBACK);
  assert.equal(await collect(c.respond('hello')), 'Back again.');
  assert.ok(alternates(c.history));
});

test('endless tool use falls back instead of going silent', async () => {
  const { c } = talk(Array.from({ length: 4 }, () => ({ tool: 'get_advice', input: { topic: 'kit' } })));
  assert.equal(await collect(c.respond('hi')), FALLBACK);
  assert.ok(alternates(c.history));
});

const melissa = JSON.parse(readFileSync(new URL('./fixtures/melissa-2025-10-27.json', import.meta.url), 'utf8'));
const feed = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });

test('a real storm is measured from the parish, and an old file is marked as a drill', async () => {
  const fetch = async (url) => (url === LIVE_FEED ? feed({ activeStorms: [] }) : feed(melissa))();
  const { is_drill: drill, storms, real_storms_now: real } = await createStormWatch({ url: 'https://example.org/old.json', fetch })('St. Elizabeth');
  assert.equal(drill, true);
  assert.deepEqual(real, []);
  assert.equal(storms.length, 1, 'the Pacific storm in the same file is left out');
  assert.deepEqual(storms[0], {
    name: 'Melissa', kind: 'hurricane', category: 5, wind_mph: 175, distance_miles: 110, distance_from: 'St. Elizabeth',
    moving: 'northwest at 2 miles per hour', updated_at: '2025-10-28T00:00:00.000Z',
  });
});

test('no storms is different from not knowing', async () => {
  const quiet = await createStormWatch({ url: LIVE_FEED, fetch: feed({ activeStorms: [] }) })();
  assert.deepEqual([quiet.is_drill, quiet.storms], [false, []]);
  for (const fetch of [feed({}, 503), feed({}), async () => { throw new Error('offline'); }]) {
    assert.deepEqual(await createStormWatch({ fetch })(), { is_drill: false, error: 'storm_information_unavailable' });
  }
});

const authToken = 'test-token';
const host = 'hotline.example';
const sign = (url, params = {}) => twilio.getExpectedTwilioSignature(authToken, url, params);
const sent = [];
let server;
let port;
const script = [];
before(async () => {
  server = createHotline({ client: fakeClient(script), model: 'test', host, authToken, send: async (m) => sent.push(m) });
  server.listen(0);
  await once(server, 'listening');
  port = server.address().port;
});
after(() => server.close());

async function openCall(on = port) {
  const ws = new WebSocket(`ws://localhost:${on}/relay`, { headers: { 'X-Twilio-Signature': sign(`wss://${host}/relay`) } });
  await once(ws, 'open');
  return ws;
}

test('/voice returns Conversation Relay TwiML only for signed requests', async () => {
  const post = (signature) =>
    fetch(`http://localhost:${port}/voice`, {
      method: 'POST',
      headers: { 'X-Twilio-Signature': signature, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CA1',
    });
  assert.equal((await post('wrong')).status, 403);
  const ok = await post(sign(`https://${host}/voice`, { CallSid: 'CA1' }));
  assert.match(await ok.text(), /<ConversationRelay url="wss:\/\/hotline\.example\/relay"/);
});

test('an unsigned phone connection is refused', async () => {
  const ws = new WebSocket(`ws://localhost:${port}/relay`);
  const [err] = await once(ws, 'error');
  assert.match(err.message, /403/);
});

test('a full call: question, lookup, text message, interruption', async () => {
  script.push(
    { tool: 'find_shelters', input: { parish: 'St. Elizabeth' } },
    { text: 'I found two shelters. Want a text?' },
    { tool: 'text_details', input: { topic: 'shelters', shelter_ids: ['st-elizabeth-4'] } },
    { text: 'Sent.' },
    { text: 'one two three four five six seven eight nine ten', slow: true },
    { text: 'Go ahead.' },
  );
  const ws = await openCall();
  const inbox = [];
  let wake = () => {};
  ws.on('message', (d) => { inbox.push(JSON.parse(d)); wake(); });
  const until = async (done) => { while (!done()) await new Promise((r) => { wake = r; }); };
  const ask = async (voicePrompt) => {
    inbox.length = 0;
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt, last: true }));
    await until(() => inbox.at(-1)?.last);
    return inbox.map((m) => m.token).join('');
  };
  ws.send(JSON.stringify({ type: 'setup', callSid: 'CA1', from: '+18765550100' }));
  assert.match(await ask('St Elizabeth'), /two shelters/);
  assert.equal(await ask('yes please'), 'Sent.');
  assert.equal(sent[0].to, '+18765550100');
  assert.match(sent[0].body, /Black River High School/);

  inbox.length = 0;
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'tell me everything', last: true }));
  await until(() => inbox.length >= 2);
  ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: 'one' }));
  assert.equal(await ask('wait'), 'Go ahead.');
  ws.close();
});

test('pressing a key works like speaking', async () => {
  const requests = [];
  const ws = await openCall();
  script.push({ text: 'Which parish?' });
  ws.send(JSON.stringify({ type: 'setup', from: '+18765550100' }));
  ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
  ws.on('message', (d) => requests.push(JSON.parse(d)));
  while (!requests.at(-1)?.last) await new Promise((r) => { ws.once('message', r); });
  assert.equal(requests.map((m) => m.token).join(''), 'Which parish?');
  assert.equal(script.length, 0);
  ws.close();
});

test('a silent caller is asked once, then the call ends politely', async (t) => {
  const quick = createHotline({ client: fakeClient([]), host, authToken, silence: { quietMs: 20, perChar: 0 } });
  quick.listen(0);
  await once(quick, 'listening');
  t.after(() => quick.close());
  const ws = await openCall(quick.address().port);
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  ws.send(JSON.stringify({ type: 'setup', from: '+18765550100' }));
  while (inbox.length < 2) await once(ws, 'message');
  assert.match(inbox[0].token, /still there/);
  assert.equal(inbox[1].type, 'end');
  ws.close();

  const params = { HandoffData: inbox[1].handoffData, SessionStatus: 'ended' };
  const res = await fetch(`http://localhost:${port}/ended`, {
    method: 'POST',
    headers: { 'X-Twilio-Signature': sign(`https://${host}/ended`, params), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  assert.match(await res.text(), /<Say>.*Goodbye.*<Hangup\/>/);
});

test('a slow reply starts with "one moment" instead of dead air', async (t) => {
  const client = fakeClient([{ text: 'Here you are.', slow: true }]);
  const slow = createHotline({ client, host, authToken, slowReplyMs: 5 });
  slow.listen(0);
  await once(slow, 'listening');
  t.after(() => slow.close());
  const ws = await openCall(slow.address().port);
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  ws.send(JSON.stringify({ type: 'setup', from: '+18765550100' }));
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
  while (!inbox.at(-1)?.last) await once(ws, 'message');
  assert.equal(inbox.map((m) => m.token).join(''), 'One moment, please. Here you are.');
  ws.close();
});

test('advice comes three tips at a time', async () => {
  const { c } = talk([]);
  const { say_now: now, only_if_they_want_more: more } = await c.runTool({ name: 'get_advice', input: { topic: 'kit' } });
  assert.deepEqual([now.length, more.length], [3, 4]);
});

test('a caller who cannot name a neighbourhood still gets shelters for the town', async () => {
  const { c } = talk([]);
  const find = (input) => c.runTool({ name: 'find_shelters', input });
  assert.equal((await find({ parish: 'St. Catherine', community: 'Portmore' })).next_step, 'ask_for_neighbourhood');
  assert.equal((await find({ parish: 'St. Catherine', any_match: true })).shelters.length, 3);
  assert.equal((await find({ parish: 'Portland', any_match: true })).next_step, 'ask_for_community');
});

test('simulated numbers can never reach a real phone, and each coordinator has their own', () => {
  const phones = shelterData.shelters.map((s) => simulatedStatus(s).coordinator_phone);
  for (const phone of phones) assert.match(phone, /^876-555-01\d\d extension \d+$/);
  assert.equal(new Set(phones).size, phones.length);
  const { shelters: [shelter] } = findShelters('St. Catherine', 'Waterford', { statusOf: (s) => simulatedStatus(s) });
  assert.equal(shelter.coordinator_phone_to_say, '8 7 6, 5 5 5, 0 1 0 1, extension 8 1');
  assert.equal(shelter.coordinator_phone, undefined);
});

test('a full shelter is reported, and one with room is listed first', () => {
  const { shelters } = findShelters('St. Catherine', 'Waterford', { statusOf: (s) => simulatedStatus(s) });
  assert.deepEqual(shelters.map((s) => [s.name, s.status, s.spaces_left]), [
    ['Portsmouth Primary School', 'open', 115],
    ['HEART School of Construction', 'full', 0],
  ]);
});

test('when nothing has room, linked shelters with room are offered', () => {
  const full = new Set(['st-catherine-80', 'st-catherine-81']);
  const statusOf = (s) => (full.has(s.id) ? { status: 'full', spaces_left: 0 } : { status: 'open', spaces_left: 9 });
  const found = findShelters('St. Catherine', 'Waterford', { statusOf });
  assert.equal(found.next_step, 'none_has_room');
  assert.equal(found.alternative.where, 'serves_some_of_the_same_communities');
  assert.deepEqual([found.alternative.status, found.alternative.parish], ['open', 'St. Catherine']);
  assert.ok(!full.has(found.alternative.id));
  assert.equal(found.only_if_they_want_another.status, 'open');
  assert.notEqual(found.only_if_they_want_another.id, found.alternative.id);
});

test('shelters are on standby until a storm is near', async () => {
  const [shelter] = shelterData.shelters;
  const status = async (stormStatus, demoEvent) => (await createShelterStatus({ stormStatus, demoEvent })())(shelter).status;
  assert.equal(await status(async () => ({ storms: [] })), 'standby');
  assert.equal(await status(async () => ({ error: 'storm_information_unavailable' })), 'unknown');
  assert.match(await status(async () => ({ storms: [{ distance_miles: 110 }] })), /open|full|closed/);
  assert.match(await status(undefined, true), /open|full|closed/);
});

test('shelter texts give status and coordinator, marked as a demo', () => {
  const body = buildText({ topic: 'shelters', shelter_ids: ['st-catherine-81'] }, { statusOf: simulatedStatus });
  assert.match(body, /^DEMO: .*not real/);
  assert.match(body, /OPEN, 115 of 200 spaces left\nCoordinator: 876-555-01\d\d extension 81/);
});
