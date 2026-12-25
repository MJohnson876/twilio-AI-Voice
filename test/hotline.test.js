import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import twilio from 'twilio';
import WebSocket from 'ws';
import { Conversation, FALLBACK, TOOLS } from '../src/agent.js';
import { findShelters, matchParish, PARISHES, shelterData, soundAlike } from '../src/data.js';
import { damageData, damageReport } from '../src/damage.js';
import { allClear, answerNow, cannotGetThrough, GO_HIGH, SPOKEN_ADVICE, WHERE_ARE_YOU } from '../src/hazards.js';
import { HINTS, hintsFor, parishIn } from '../src/hearing.js';
import { groundAt, onHighGround, placeIn, shelterUp, wayUp } from '../src/heights.js';
import { demoHelpPoints, helpPoints } from '../src/helppoints.js';
import { createQuakeWatch } from '../src/quakes.js';
import { agrees, createRequests, demoRequests, readNeed, TEAMS } from '../src/requests.js';
import { createHotline } from '../src/server.js';
import { createSite } from '../src/site.js';
import { buildText, createTexter } from '../src/sms.js';
import { stations, stationsFor, wantsLine, writeLines } from '../src/stations.js';
import { createShelterStatus, simulatedStatus } from '../src/status.js';
import { createStormWatch, LIVE_FEED } from '../src/storms.js';
import { createTravel, findPlace, simulatedIncidents } from '../src/travel.js';
import { forVoice } from '../src/voice.js';

const island = JSON.parse(readFileSync(new URL('../data/map.json', import.meta.url), 'utf8'));

// A stand-in for the Claude client that plays back scripted replies.
function fakeClient(script) {
  const requests = [];
  return {
    requests,
    messages: {
      create: async () => ({}),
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

const LINES_FOR_MAY_PEN = 'If you cannot get through, try the station. For May Pen police, call 8 7 6, 9 8 6, 2 2 0 8. For May Pen fire station, call 8 7 6, 9 8 6, 2 1 9 2. If nobody answers there, call 1 1 9 or 1 1 0 again.';
const LINES_FOR_BLACK_RIVER = 'If you cannot get through, try the station. For Black River police, call 8 7 6, 9 6 5, 2 2 3 2. For Black River fire station, call 8 7 6, 9 6 5, 2 2 2 2. If nobody answers there, call 1 1 9 or 1 1 0 again.';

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
  ws.send(JSON.stringify({ type: 'setup', from: '+18765550100' }));
  ws.send(JSON.stringify({ type: 'dtmf', digit: '3' }));
  ws.on('message', (d) => requests.push(JSON.parse(d)));
  while (!requests.at(-1)?.last) await new Promise((r) => { ws.once('message', r); });
  assert.match(requests.map((m) => m.token).join(''), /^What is it about\?.*earthquakes, tsunamis/);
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

test('spoken advice is short enough to remember', () => {
  for (const [topic, say] of Object.entries(SPOKEN_ADVICE)) assert.ok(say.split(' ').length <= 75, `${topic}: ${say.split(' ').length} words`);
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
  const both = buildText({ topic: 'shelters', shelter_ids: ['st-catherine-80', 'st-catherine-81'] }, { statusOf: simulatedStatus });
  assert.ok(both.indexOf('OPEN') < both.indexOf('FULL') && both.includes('FULL'), 'the open one comes first');
});

const demoTravel = createTravel({ incidents: simulatedIncidents });
const shelterById = (id) => shelterData.shelters.find((s) => s.id === id);
const drive = (parish, from, id, travel = demoTravel) => travel(parish, from).to(shelterById(id));

test('known drives come out at realistic times', () => {
  const travel = createTravel();
  const between = (parish, from, name, low, high) => {
    const shelter = shelterData.shelters.find((s) => s.name.startsWith(name));
    const { drive_minutes: minutes } = travel(parish, from).to(shelter);
    assert.ok(minutes >= low && minutes <= high, `${from} to ${name}: ${minutes} minutes`);
  };
  between('St. Andrew', 'Half Way Tree', 'Montego Bay High', 150, 210);
  between('St. Andrew', 'Half Way Tree', 'Ocho Rios High', 70, 100);
  between('St. James', 'Montego Bay', 'Black River High', 90, 130);
});

test('a starting point can be a community, a landmark or a near spelling', () => {
  assert.equal(findPlace('Kingston', 'halfway tree').name, 'Half Way Tree');
  assert.equal(findPlace('St. James', 'Montego Bay High').name, 'Montego Bay High');
  assert.equal(findPlace('St. Catherine', 'Waterfard').spelling_differs, true);
  assert.equal(findPlace('St. Catherine', 'Atlantis Under Sea'), null);
  assert.equal(findPlace('St. Catherine', 'constructor'), null);
});

test('a closed road is named, and the time is for another way', () => {
  const way = drive('St. Catherine', 'Waterford', 'st-catherine-81');
  assert.deepEqual(way.closed_on_the_usual_way.map((i) => i.road), ['Southern Parade']);
  assert.ok(way.drive_minutes > way.usual_drive_minutes);
  assert.equal(way.road_news, 'simulated');
});

test('a slow road adds time and is named', () => {
  const way = drive('St. Elizabeth', 'Black River', 'st-elizabeth-4');
  assert.deepEqual(way.delays_on_the_way.map((i) => i.cause), ['fallen trees']);
});

test('without road news we say that we cannot check, and never invent a closure', () => {
  const way = drive('St. Catherine', 'Waterford', 'st-catherine-81', createTravel());
  assert.equal(way.road_news, 'cannot_check');
  assert.equal(way.closed_on_the_usual_way, undefined);
});

test('every simulated incident is on a real stretch of road', () => {
  for (const incident of simulatedIncidents) {
    const closed = createTravel({ incidents: [{ ...incident, effect: 'closed' }] });
    const hit = [...PARISHES].some((parish) => ['Waterford', 'Spanish Town', 'Papine', 'Castleton', 'Black River', 'Half Way Tree'].some((from) => {
      const { place, to } = closed(parish, from);
      return place && shelterData.shelters.some((s) => to(s).closed_on_the_usual_way);
    }));
    assert.ok(hit, incident.road);
  }
});

test('a shelter that cannot be reached is not the only answer', () => {
  const cutOff = createTravel({ incidents: [{ ...simulatedIncidents[0], within_metres: 5000 }] });
  const result = findShelters('St. Catherine', 'Portsmouth', { statusOf: (s) => ({ status: s.id === 'st-catherine-80' ? 'full' : 'open', spaces_left: 5 }), travel: cutOff });
  const best = result.alternative ?? result.shelters[0];
  assert.ok(!best.travel.no_open_road);
});

test('when nothing has room, the alternative is the shortest drive', () => {
  const statusOf = (s) => ({ status: /Montego Bay High/.test(s.name) ? 'full' : 'open', spaces_left: 5 });
  const { next_step: next, alternative, only_if_they_want_another: another } = findShelters('St. James', 'Montego Bay', { anyMatch: true, statusOf, travel: demoTravel });
  assert.equal(next, 'none_has_room');
  assert.ok(alternative.travel.drive_minutes <= another.travel.drive_minutes);
});

test('a community that is on the map but not on the list gets shelters a short drive away', () => {
  const { next_step: next, shelters } = findShelters('St. Andrew', 'Beverly Hills', { statusOf: () => ({ status: 'open', spaces_left: 5 }), travel: demoTravel });
  assert.equal(next, 'community_not_listed_these_are_a_short_drive_away');
  assert.ok(shelters.every((s) => s.travel.in_the_same_community || s.travel.drive_minutes <= 30));
});

test('the text repeats the drive and the closed road from the call', async () => {
  const texts = [];
  const { c } = talk([
    { tool: 'find_shelters', input: { parish: 'St. Catherine', community: 'Waterford' } },
    { tool: 'text_details', input: { topic: 'shelters', shelter_ids: ['st-catherine-81'] } },
    { text: 'Sent.' },
  ], createTexter({ to: '+18765550123', send: async ({ body }) => texts.push(body) }));
  c.travel = demoTravel;
  await collect(c.respond('Waterford, and text it to me'));
  assert.match(texts[0], /About 10 min drive from Waterford, 1.5 miles, without traffic\nDEMO closed: Southern Parade \(flooding\)/);
});

test('a shelter can be looked up by name from another community', () => {
  const options = { shelterName: 'Portsmouth Primary', statusOf: (s) => simulatedStatus(s), travel: demoTravel };
  const { shelters } = findShelters('St. Catherine', 'Bog Walk', options);
  assert.deepEqual(shelters.map((s) => s.id), ['st-catherine-81']);
  assert.ok(shelters[0].travel.closed_on_the_usual_way.some((i) => i.road === 'Bog Walk Gorge'));
  assert.equal(findShelters('St. Catherine', undefined, options).shelters.length, 1);
  const none = findShelters('St. Catherine', 'Bog Walk', { ...options, shelterName: 'Hogwarts School' });
  assert.equal(none.next_step, 'no_shelter_with_that_name_in_this_parish');
});

test('road questions get the reports we have, or a plain "cannot check"', async () => {
  const { c } = talk([]);
  const ask = async (input) => { await c.runTool({ name: 'get_road_news', input }); return c.markers.get('[ROAD NEWS]'); };
  assert.match(await ask({ road: 'Bog Walk Gorge' }), /cannot check/);
  c.incidents = simulatedIncidents;
  assert.match(await ask({ road: 'the gorge road' }), /^Bog Walk Gorge .* is closed because of flooding\.$/);
  assert.equal(await ask({ road: 'Mandela Highway' }), 'I have no report about Mandela Highway, but that does not mean it is open.');
  assert.match(await ask({ road: 'High Street', parish: 'St. Elizabeth' }), /slow/);
  assert.match(await ask({ road: 'High Street', parish: 'St. Catherine' }), /no report/);
  assert.match(await ask({ road: 'Main Road', parish: 'Hanover' }), /no report/);
  assert.match(await ask({ road: 'Junction Main Road', parish: 'St. Andrew' }), /landslide/);
  assert.match(await ask({ parish: 'Hanover' }), /no reports about roads in Hanover.*they are open/);
  assert.match(await ask({ parish: 'St. Catherine' }), /Southern Parade .* closed .*Bog Walk Gorge .* closed/);
});

test('every closed road on the usual way is named in one sentence', () => {
  assert.equal(
    drive('St. Catherine', 'Bog Walk', 'st-catherine-81').say,
    'Portsmouth Primary School is about 45 minutes\' drive from Bog Walk. Bog Walk Gorge and Southern Parade are closed because of flooding, so that time is for another way round.',
  );
  assert.equal(drive('St. Elizabeth', 'Black River', 'st-elizabeth-4').say, 'Black River High School is about 10 minutes\' drive from Black River. High Street in Black River is slow because of fallen trees, and that time allows for it.');
  assert.equal(drive('St. Andrew', 'Papine', 'kingston-st-andrew-62').say, 'Papine High School is about 5 minutes\' drive from Papine.');
});

test('the drive is spoken from our records, with one radio reminder per call', async () => {
  const find = { tool: 'find_shelters', input: { parish: 'St. Catherine', community: 'Waterford' } };
  const { c, client } = talk([
    find,
    { text: 'Portsmouth Primary School is open. [DRIVE st-catherine-81]. Shall I text you?' },
    { text: '[DRIVE st-catherine-81] [DRIVE made-up] Anything else?' },
    { text: '[WALK st-catherine-81]' },
  ]);
  c.travel = demoTravel;
  c.incidents = simulatedIncidents;
  const drive81 = "Portsmouth Primary School is about 10 minutes' drive from Waterford. Southern Parade is closed because of flooding, so that time is for another way round.";
  const first = await collect(c.respond('Waterford'));
  assert.equal(first, `Portsmouth Primary School is open. ${drive81} Check the radio before you leave, and avoid flood water. Shall I text you?`);
  assert.ok((await collect(c.respond('how long?'))).startsWith(`${drive81} `));
  assert.equal(await collect(c.respond('can I walk?')), 'Portsmouth Primary School is about 40 minutes on foot. Go only if officials say it is safe. Southern Parade in Portmore is closed because of flooding.');
  const seen = JSON.stringify(client.requests[1].messages);
  assert.ok(seen.includes('[DRIVE st-catherine-81]') && !seen.includes('minutes'));
});

test('no text is sent until the caller agrees', async () => {
  const tries = async (said, heard) => {
    let sent = 0;
    const { c } = talk([{ text: said }, { tool: 'text_details', input: { topic: 'kit' } }, { text: 'Done.' }], async () => { sent += 1; return { ok: true }; });
    await collect(c.respond('hello'));
    await collect(c.respond(heard));
    return sent === 1;
  };
  const offer = 'Shall I text you the details?';
  for (const heard of ['Yes please', 'ya man', 'Okay.', 'text it to me', 'Can you send me that?', 'No problem, text it to me', 'of course', 'mi want it', 'Yes, thank you', 'yeah man send it']) assert.ok(await tries(offer, heard), heard);
  for (const heard of ['can I walk there?', 'yes, but can I walk there?', 'Yes, I have a car', 'send someone to help me', 'is it ok to walk?', 'sure is raining', 'not now', 'No thanks', "no, don't text me", 'which one is open?']) assert.ok(!(await tries(offer, heard)), heard);
  assert.ok(!(await tries('It is open.', 'Okay.')));
  assert.ok(await tries('It is open.', 'Text me the address'));
});

test('asked if the way is safe, we never say yes', () => {
  assert.equal(drive('St. Elizabeth', 'Black River', 'st-elizabeth-4').say_roads, 'I cannot say that the way is safe. High Street in Black River is slow because of fallen trees.');
  assert.match(drive('St. Andrew', 'Papine', 'kingston-st-andrew-62').say_roads, /cannot say that the way is safe.*does not mean it is clear/);
  assert.match(drive('St. Elizabeth', 'Black River', 'st-elizabeth-4', createTravel()).say_roads, /cannot check for road closures/);
});

test('damage is ranked by badly damaged buildings, and an unseen place is never called unharmed', () => {
  const counts = damageData.areas.map((a) => a.severe);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  for (const a of damageData.areas) assert.ok(a.severe <= a.damaged && a.damaged <= a.checked, a.name);

  const blackRiver = damageReport({ community: 'black river' });
  assert.equal(blackRiver.page, 'st-elizabeth-black-river');
  assert.match(blackRiver.say, /^In the real Hurricane Melissa in October 2025, 495 of the 826 buildings checked in Black River, St. Elizabeth, looked badly damaged.*not an inspection/);
  assert.match(damageReport().say, /Savanna-la-Mar in Westmoreland, with 2,384, or 31 percent.*cover only parts of Westmoreland, St. Elizabeth and St. James/);
  assert.match(damageReport({ parish: 'St. Elizabeth' }).say, /Crawford.*Black River/);
  assert.equal(damageReport().page, 'all');
  for (const unseen of [{ community: 'Portmore' }, { parish: 'Kingston' }, { parish: 'Hanover' }]) {
    const { found, say } = damageReport(unseen);
    assert.ok(!found && say.includes('does not mean it had no damage'), say);
  }
  assert.match(damageReport({ parish: 'St. James', community: 'Cambridge' }).say, /none of the 148 .*Cloud hid more than half/);
});

test('a coordinator hears the damage report from our records, then gets the map by text', async () => {
  const body = [];
  const { c, client } = talk(
    [
      { tool: 'get_damage_report', input: { community: 'Black River' } },
      { text: '[DAMAGE]. Shall I text you the map?' },
      { tool: 'text_details', input: { topic: 'damage_map' } },
      { text: 'Sent.' },
    ],
    createTexter({ to: '+18765550100', send: async (m) => body.push(m.body), mapUrl: `https://${host}/damage/` }),
  );
  const heard = await collect(c.respond('How bad is Black River?'));
  assert.equal(heard, `${damageReport({ community: 'Black River' }).say} Shall I text you the map?`);
  assert.ok(!JSON.stringify(client.requests[1].messages).includes('495'));
  await collect(c.respond('Yes please'));
  assert.ok(body[0].includes(`https://${host}/damage/#st-elizabeth-black-river`) && body[0].includes('not a new storm'), body[0]);
  assert.equal(buildText({ topic: 'damage_map' }, { mapUrl: 'https://x/' }), null);
});

test('the damage map is served, and nothing outside it', async () => {
  const get = (path) => fetch(`http://localhost:${port}${path}`);
  const page = await get('/damage/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Hurricane Melissa/);
  assert.equal((await get('/damage')).url, `http://localhost:${port}/damage/`);
  assert.equal((await (await get('/damage/damage.json')).json()).areas.length, damageData.areas.length);
  for (const path of ['leaflet/leaflet.js', 'map.js', 'buildings.json', `closeups/${damageData.areas[0].closeup.file}`]) assert.equal((await get(`/damage/${path}`)).status, 200, path);
  for (const path of ['../package.json', '%2e%2e/package.json', '..%2f.env', 'shelters.json']) assert.equal((await get(`/damage/${path}`)).status, 404, path);
});

const NEED = { parish: 'St. Elizabeth', community: 'Crawford', landmark: 'near the school', needs: ['drinking_water', 'transport'], people: 3, vulnerable: ['older_person'], injured: false };
const caller = (script, requests, phone = '+18765550100') => {
  const { c, client } = talk(script);
  Object.assign(c, { requests, phone });
  return { c, client };
};

test('a request goes on the board only after it is read back and the caller says yes', async () => {
  const requests = createRequests();
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '[NEED]' }], requests);
  const heard = await collect(c.respond('We need water and a ride'));
  assert.equal(heard, "I have this. 3 people in Crawford, St. Elizabeth, near the school, need drinking water and a ride to a shelter. They include an older person. This is practice, so nobody will be sent. Shall I add that to the coordinators' practice board, with the last four digits of your number? Yes or no?");
  assert.equal(requests.list().length, 0);
  assert.match(await collect(c.respond('Yes please')), /^Done. That is number 1 on the practice board. Nobody is being sent. .*1 1 9/);
  const [saved] = requests.list();
  assert.deepEqual([saved.community, saved.people, saved.urgency, saved.phone_ending], ['Crawford', 3, 2, '0100']);
  assert.ok(Array.isArray(saved.at));
  assert.ok(!JSON.stringify(requests.list()).includes('+1876'));
  assert.ok(alternates(c.history));
  // The model must not see our words as its own, or it takes them back.
  assert.equal(c.history.at(-1).content, '[ADDED]');
  c.noteInterrupt('Done. That is');
  assert.equal(c.history.at(-1).content, '[ADDED] (The caller interrupted here.)');
});

test('if the AI claims a request was added, the caller hears the truth', async () => {
  const requests = createRequests();
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '[NEED]' }, { text: '[ADDED]' }, { text: '[ADDED]' }], requests);
  await collect(c.respond('We need water'));
  assert.match(await collect(c.respond('Yes, but hurry')), /not on the practice board yet\. Shall I add it/);
  assert.match(await collect(c.respond('yes')), /^Done/);
  assert.match(await collect(c.respond('did it work?')), /number 1, for Crawford, is still waiting/);
  assert.equal(requests.list().length, 1);
});

test('the read-back is always spoken once, wherever the AI writes its marker', async () => {
  const readBack = /^I have this.*Yes or no\?$/;
  for (const script of [
    [{ text: '[NEED]', tool: 'report_need', input: NEED }, { text: '' }],
    [{ tool: 'report_need', input: NEED }, { text: '' }],
    [{ tool: 'report_need', input: NEED }, { text: '[NEED]. [NEED]' }],
  ]) {
    const { c } = caller(script, createRequests());
    const heard = await collect(c.respond('We need water'));
    assert.match(heard, readBack);
    assert.equal(heard.split('I have this').length, 2);
    assert.equal(c.history.at(-1).content.at(-1).text, '[NEED]');
  }
});

test('a request waits for its yes through other answers, then is left off', async () => {
  const start = [{ tool: 'report_need', input: NEED }, { text: '' }];
  const asks = /Your request is not on the practice board yet\. Shall I add it\? Please say yes or no\.$/;
  const requests = createRequests();
  const { c } = caller([...start, { text: 'Your request is on the board for your brother.' }, { text: 'Take your time.' }, { text: 'Okay.' }], requests);
  await collect(c.respond('He needs water'));
  const heard = await collect(c.respond('just him, one person'));
  assert.match(heard, asks);
  assert.ok(!heard.includes('brother') && !JSON.stringify(c.history).includes('brother'));
  assert.match(await collect(c.respond('hmm maybe')), asks);
  assert.match(await collect(c.respond('hmm')), /left your request off the board/);
  assert.equal(requests.list().length, 0);

  const second = caller([...start, { text: 'Take your time.' }], requests).c;
  await collect(second.respond('We need water'));
  await collect(second.respond('hmm maybe'));
  assert.match(await collect(second.respond('add it please')), /^Done/);
});

test('danger comes before a waiting request, and the request is still asked about later', async () => {
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '' }, { text: 'Please hang up now and call 1 1 9, or 1 1 0.' }, { text: 'I am sorry.' }], createRequests());
  await collect(c.respond('We need water'));
  assert.equal(await collect(c.respond('the water is rising')), `Please hang up now and call 1 1 9, or 1 1 0. ${LINES_FOR_BLACK_RIVER}`);
  assert.match(await collect(c.respond('I called them')), /1 1 9, or 1 1 0.*Shall I add it/);
});

test('only a clear no drops a request', async () => {
  const after = async (words) => {
    const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '' }, { text: 'Okay.' }], createRequests());
    await collect(c.respond('We need a ride'));
    return collect(c.respond(words));
  };
  for (const words of ['No', 'no thanks', 'No, never mind', "Don't add it", 'no man', 'cancel that']) assert.match(await after(words), /left your request off/, words);
  for (const words of ["I don't have a car", 'No, four people', 'nobody is hurt', "we don't want to stay here"]) assert.match(await after(words), /Shall I add it/, words);
});

test('when someone is hurt, every reply has the numbers and none hints that help is coming', async () => {
  const hurt = { ...NEED, needs: ['medical_care'], injured: true };
  const { c } = caller([
    { tool: 'report_need', input: hurt }, { text: '' },
    { text: 'I am sorry. Keep pressure on his wound until help reaches you. An ambulance is on its way.' },
    { text: 'Please say yes, or call 1 1 9 or 1 1 0.' },
  ], createRequests());
  await collect(c.respond('my brother is bleeding'));
  assert.equal(await collect(c.respond('I cannot get through')), `${LINES_FOR_BLACK_RIVER} I am sorry. Your request is not on the practice board yet. Shall I add it? Please say yes or no.`);
  assert.match(await collect(c.respond('just him')), /1 1 0\. Your request is not on the practice board yet/);
  const fine = talk([{ text: 'Nobody can be sent, so no help is coming from this line. The coordinator can help you get there. Stay inside until the storm passes.' }]).c;
  assert.match(await collect(fine.respond('hi')), /^Nobody.*storm passes\.$/);
});

test('a yes does not count if the caller talked over the read-back', async () => {
  const requests = createRequests();
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '' }, { text: 'Sure.' }], requests);
  await collect(c.respond('We need water'));
  c.noteInterrupt('I have this. 3 people');
  assert.match(await collect(c.respond('yes')), /I have this\. 3 people/);
  assert.equal(requests.list().length, 0);
  assert.match(await collect(c.respond('yes')), /^Done/);
});

test('the AI cannot say that a request was added when nothing was', async () => {
  const say = async (text, requests = createRequests()) => collect(caller([{ text }], requests).c.respond('ok'));
  for (const claim of ['I have noted that for you.', 'Your request for St. Elizabeth is on the board.', 'It has been added.', 'I passed it on.']) {
    assert.equal(await say(`Okay. ${claim}`), 'Okay. Nothing has been added to the board.', claim);
  }
  for (const fine of ['Shall I add a request to the practice board?', 'I can add a request to the board.', 'It is not on the board.', 'Say yes when the system asks, so the request goes on the board.', 'Black River High School is open.']) assert.equal(await say(fine), fine);
  const requests = createRequests();
  requests.add(readNeed(NEED).need, '+18765550100');
  assert.equal(await say('Your request is on the board.', requests), 'Your request is on the board.');
});

test('a bleach strength we have no amounts for gets boiling instead', async () => {
  const ask = async (words) => {
    const { c } = talk([{ tool: 'get_advice', input: { topic: 'water' } }, { text: '[ADVICE]' }]);
    return collect(c.respond(words));
  };
  for (const words of ['My bleach is 6 percent', 'it is 8.25%', 'six percent bleach']) assert.match(await ask(words), /^I only have amounts for 3 to 5 percent bleach, so boil the water instead/, words);
  for (const words of ['my bleach is 5 percent', 'how much bleach?']) assert.match(await ask(words), /2 drops for each litre/, words);
});

test('anything but a clear yes goes back to the agent, and nothing is added', async () => {
  for (const words of ['No', 'Yes, but it is four people', 'Is that right?', 'not right', 'yes send help now', 'wait', 'ok what is the number']) assert.ok(!agrees(words), words);
  for (const words of ['Yes', 'ya man', "Yes, that's right.", 'Okay, put it on the board', 'mm hm, yes', 'go ahead']) assert.ok(agrees(words), words);
  const requests = createRequests();
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '[NEED]' }, { text: 'What should I change?' }, { text: 'Hello.' }], requests);
  await collect(c.respond('We need water'));
  assert.match(await collect(c.respond('No')), /^What should I change\? I have left your request off the board/);
  assert.match(c.history.at(-1).content.at(-1).text, /\[LEFT OFF\]$/);
  await collect(c.respond('Yes')); // answers the new question, not the old one
  assert.equal(requests.list().length, 0);
});

test('a request that is missing something is not read back', async () => {
  const { c } = caller([], createRequests());
  assert.deepEqual((await c.runTool({ name: 'report_need', input: { parish: 'Hanover', community: ' ', needs: ['gold'], people: 0 } })).missing, ['community', 'needs', 'people']);
  c.requests = null;
  await c.runTool({ name: 'report_need', input: NEED });
  assert.match(c.needWords, /cannot take requests/);
});

test('someone hurt is told to call 119 before anything else', async () => {
  const { c } = caller([{ tool: 'report_need', input: { ...NEED, injured: true } }, { text: '[NEED]' }], createRequests());
  assert.match(await collect(c.respond('I cannot get through to them')), /^For real help, call 1 1 9, or 1 1 0/);
});

test('one caller cannot fill the board, and only their phone can ask about their request', async () => {
  const requests = createRequests();
  const { need } = readNeed(NEED);
  for (const ok of [true, true, true, false]) assert.equal(requests.add(need, '+18765550100').ok, ok);
  assert.ok(requests.add(need, '+18765550101').ok);
  const { c } = caller([], requests, '+18765550101');
  const progress = async () => { await c.runTool({ name: 'check_request', input: {} }); return c.markers.get('[REQUEST]'); };
  assert.match(await progress(), /number 4, for Crawford, is still waiting/);
  requests.change(4, 'take', TEAMS[0]);
  assert.match(await progress(), /taken on the board by Health team.*nobody is being sent/);
  c.phone = '+18765550102';
  assert.match(await progress(), /no request from this phone/);
  c.phone = null;
  assert.match(await progress(), /number is hidden/);
});

test('the board lists the most urgent first, and two teams cannot take one request', () => {
  const requests = createRequests({ demo: demoRequests });
  const list = requests.list();
  assert.equal(list.length, demoRequests.length);
  assert.ok(list.every((r) => r.at && r.demo), 'every made-up place is on the map');
  assert.deepEqual(list.map((r) => r.urgency), list.map((r) => r.urgency).sort());
  const { id } = list.find((r) => r.status === 'waiting');
  assert.ok(requests.change(id, 'take', 'Supply team 1').ok);
  assert.deepEqual(requests.change(id, 'take', 'Supply team 2'), { ok: false, reason: 'already_changed', status: 'taken', team: 'Supply team 1' });
  assert.equal(requests.change(id, 'take', '<b>me</b>').reason, 'bad_request');
  assert.ok(requests.change(id, 'done').ok && requests.change(id, 'put_back').ok);
});

test("a caller's request is deleted after a day, and the made-up ones start again", () => {
  let time = 1e12;
  const requests = createRequests({ demo: demoRequests, now: () => time });
  requests.add(readNeed(NEED).need, null);
  requests.change(1, 'take', TEAMS[0]);
  time += 7 * 3600_000;
  assert.equal(requests.list().length, demoRequests.length + 1);
  assert.equal(requests.list().find((r) => r.id === 1).status, 'waiting');
  time += 24 * 3600_000;
  assert.equal(requests.list().length, demoRequests.length);
});

test('hospital and water news is marked as made up, and never guessed', () => {
  for (const parish of PARISHES) for (const kind of ['hospitals', 'water']) assert.match(helpPoints(demoHelpPoints, { parish, kind }).say, /^In this demo, .*\.$/);
  assert.match(helpPoints(demoHelpPoints, { parish: 'St. Elizabeth', kind: 'hospitals' }).say, /Black River Hospital is closed .* Mandeville Regional Hospital in Manchester is open/);
  assert.match(helpPoints(null, { parish: 'St. Elizabeth', kind: 'hospitals' }).say, /cannot check/);
});

test('bleach amounts are said and texted from our records', async () => {
  const { c, client } = talk([{ tool: 'get_advice', input: { topic: 'water' } }, { text: '[ADVICE] Shall I text you that?' }]);
  assert.match(await collect(c.respond('is the water safe?')), /at least one minute.*3 to 5 percent chlorine.*2 drops for each litre, or half a teaspoon for a 20 litre bucket.*30 minutes/);
  assert.ok(!JSON.stringify(client.requests[1].messages).includes('drops'));
  assert.match(buildText({ topic: 'water' }), /^Making water safe:.*2 drops/s);
  assert.match(buildText({ topic: 'illness' }), /leptospirosis/);
});

test('the board and typing page need the access code', async (t) => {
  const requests = createRequests({ demo: demoRequests });
  const code = 'a-long-test-code';
  const chats = [];
  const startChat = ({ phone, send }) => { chats.push(phone); return { async *respond(text) { await send({ body: 'A text' }); yield `You said ${text}`; } }; };
  const web = createHotline({ client: fakeClient([]), host, authToken: null, site: createSite({ requests, startChat, code, maxMessagesPerDay: 1 }) });
  web.listen(0);
  await once(web, 'listening');
  t.after(() => web.close());
  const base = `http://localhost:${web.address().port}`;
  const post = (path, body, cookie = '', type = 'application/json') => fetch(base + path, { method: 'POST', headers: { 'Content-Type': type, Cookie: cookie }, body: JSON.stringify(body) });

  for (const path of ['/', '/board/', '/try/', '/login/', '/site/board.js', '/site/island.json']) assert.equal((await fetch(base + path)).status, 200, path);
  assert.equal((await fetch(`${base}/site/../package.json`)).status, 404);
  assert.equal((await fetch(`${base}/api/requests`)).status, 401);
  assert.equal((await post('/api/requests', { id: 1, action: 'take', team: TEAMS[0] })).status, 401);
  assert.equal((await post('/api/call/start', {})).status, 401);
  assert.equal((await post('/api/login', { code: 'wrong' })).status, 403);

  const login = await post('/api/login', { code });
  assert.match(login.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const seen = await (await fetch(`${base}/api/requests`, { headers: { Cookie: cookie } })).text();
  assert.ok(seen.includes('Crawford') && !seen.includes('+1876'));
  assert.equal((await post('/api/requests', { id: 1, action: 'take', team: TEAMS[0] }, cookie, 'text/plain')).status, 400, 'another site cannot post a form');
  assert.equal((await post('/api/requests', { id: 1, action: 'take', team: TEAMS[0] }, cookie)).status, 200);
  assert.equal((await post('/api/requests', { id: 1, action: 'take', team: TEAMS[1] }, cookie)).status, 409);

  assert.equal((await post('/api/call/say', { text: 'hi' }, cookie)).status, 409);
  await post('/api/call/start', {}, cookie);
  assert.match(chats[0], /^\+187655501\d\d$/);
  assert.deepEqual(await (await post('/api/call/say', { text: 'hi' }, cookie)).json(), { reply: 'You said hi', texts: ['A text'] });
  assert.equal((await post('/api/call/say', { text: 'hi' }, cookie)).status, 429);

  // With no Twilio settings the phone line must refuse everyone.
  assert.equal((await fetch(`${base}/voice`, { method: 'POST', body: '' })).status, 403);
  for (let i = 0; i < 30; i += 1) await post('/api/login', { code: 'wrong' });
  assert.equal((await post('/api/login', { code })).status, 429);
});

test('a landmark that is not on the map falls back to the community', () => {
  const options = { startingPoint: 'the Baptist church', statusOf: (s) => simulatedStatus(s), travel: demoTravel };
  const { shelters, starting_point: start } = findShelters('St. Elizabeth', 'Black River', options);
  assert.equal(start.name, 'Black River');
  assert.match(shelters[0].travel.say, /drive from Black River\. High Street .* fallen trees/);
  const lost = findShelters('St. Elizabeth', 'Zzyzx', options);
  assert.ok(lost.starting_point.not_on_our_map);
});

test('numbers and short forms are written out for the voice', () => {
  for (const [written, said] of [
    ['call 1 1 9, or 1 1 0', 'call one one nine, or one one zero'],
    ['115 spaces left', 'one hundred and fifteen spaces left'],
    ["1.5 miles from St. Elizabeth, near Mt. Pleasant", 'one point five miles from Saint Elizabeth, near Mount Pleasant'],
    ['October 27, 2025', 'October twenty-seventh, twenty twenty-five'],
    ['150,304 buildings', 'one hundred and fifty thousand three hundred and four buildings'],
    ['3 to 5 percent, or 6%', 'three to five percent, or six percent'],
    ['No numbers here. ', 'No numbers here. '],
  ]) assert.equal(forVoice(written), said);
});

test('speech recognition gets the places in the parish, within the limit Deepgram sets', () => {
  for (const hints of [HINTS, ...PARISHES.map(hintsFor)]) {
    assert.ok(hints.split(',').length <= 50 && hints.length <= 800);
    assert.ok(hints.includes('St. Elizabeth'));
  }
  assert.match(hintsFor('St. Elizabeth'), /Black River.*Malvern/);
  assert.equal(parishIn("I'm in Saint Elizabeth, near Santa Cruz"), 'St. Elizabeth');
  assert.equal(parishIn('Kingston or Hanover'), null);
});

test('a misheard place is asked about, never assumed, and short names are known', () => {
  const travel = createTravel();
  for (const [parish, heard, meant] of [['St. Catherine', 'Portmoor', 'Portmore'], ['St. Thomas', 'Yalas', 'Yallahs'], ['St. Elizabeth', 'Santa Cruise', 'Santa Cruz']]) {
    const found = findShelters(parish, heard, { travel });
    assert.deepEqual([found.next_step, found.did_they_mean, found.shelters], ['check_the_name', meant, []]);
  }
  assert.equal(soundAlike(['Malvern', 'Melvern'], 'Mulvern'), null);
  assert.equal(findPlace('Westmoreland', 'Sav').name, 'Savanna-la-Mar');
  assert.equal(findPlace('St. Ann', 'Ochi').name, 'Ocho Rios');
});

test('a yes to "are you still there" agrees only to the question it repeats', async () => {
  const requests = createRequests();
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '' }, { text: 'Here I am.' }], requests);
  assert.match(c.nudge(), /still there\? You can speak, or press 1/);
  await collect(c.respond('We need water'));
  assert.match(c.nudge(), /^Are you still there\? Your request is not on the practice board yet\. Shall I add it\?/);
  assert.match(await collect(c.respond('yes')), /^Done/);
  assert.match(c.nudge(), /press 1/);
  await collect(c.respond('yes'));
  assert.equal(requests.list().length, 1);
  assert.ok(alternates(c.history));
});

test('the caller is not told how the system works', async () => {
  const { c } = caller([{ text: 'The phone system will read the details back to you now. ', tool: 'report_need', input: NEED }, { text: 'I will read it back.' }], createRequests());
  assert.match(await collect(c.respond('We need water')), /^I have this\./);
});

test('the phone line listens for the parish, answers a wrong key, and says if a request was left off', async (t) => {
  const line = createHotline({ client: fakeClient([{ tool: 'report_need', input: NEED }, { text: '' }]), host, authToken, requests: createRequests(), silence: { quietMs: 60, perChar: 0 } });
  line.listen(0);
  await once(line, 'listening');
  t.after(() => line.close());
  const ws = await openCall(line.address().port);
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  const until = async (match) => { while (!inbox.some(match)) await once(ws, 'message'); };
  ws.send(JSON.stringify({ type: 'setup', from: '+18765550100' }));
  ws.send(JSON.stringify({ type: 'dtmf', digit: '7' }));
  await until((m) => /press one for shelters/.test(m.token));
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'Three of us in St Elizabeth need water', last: true }));
  await until((m) => m.type === 'end');
  assert.match(inbox.find((m) => m.type === 'hints').hints, /Black River/);
  assert.ok(inbox.some((m) => /Saint Elizabeth/.test(m.token)));
  assert.match(inbox.at(-1).handoffData, /not_agreed/);
  ws.close();
});

test('a yes to an offered text is sent at once, but only if the offer came last', async () => {
  const setUp = (offer, ...more) => {
    const texts = [];
    const client = fakeClient([{ tool: 'find_shelters', input: { parish: 'St. Catherine', community: 'Waterford' } }, { text: offer }, ...more]);
    const statusOf = async () => simulatedStatus;
    return { texts, client, c: new Conversation({ client, model: 'test', travel: createTravel({ incidents: simulatedIncidents }), shelterStatus: statusOf, sendText: async (input) => { texts.push(input); return { ok: true }; } }) };
  };
  const [near] = findShelters('St. Catherine', 'Waterford', { statusOf: simulatedStatus, travel: createTravel() }).shelters;
  const offer = `${near.name} is open. [DRIVE ${near.id}] Shall I text you the address?`;
  const first = setUp(offer);
  await collect(first.c.respond('Waterford'));
  assert.match(await collect(first.c.respond('yes please')), /^I have sent it/);
  assert.deepEqual(first.texts.map((x) => x.shelter_ids), [[near.id]]);
  assert.equal(first.client.requests.length, 2);
  // The model must see that it was sent, and a later yes must not send it again.
  assert.equal(first.c.history.at(-3).content[0].name, 'text_details');
  first.c.heard = 'is a storm near?';
  assert.equal((await first.c.runTool({ name: 'text_details', input: { topic: 'shelters', shelter_ids: [near.id] } })).reason, 'already_sent');
  assert.ok(alternates(first.c.history));

  const other = setUp(`${offer} Or do you need water?`, { text: 'Which one?' });
  await collect(other.c.respond('Waterford'));
  assert.equal(await collect(other.c.respond('yes')), 'Which one?');
  const cutOff = setUp(offer, { text: 'Pardon?' });
  await collect(cutOff.c.respond('Waterford'));
  cutOff.c.noteInterrupt(near.name);
  assert.equal(await collect(cutOff.c.respond('yes')), 'Pardon?');
});

test('first aid of its own is never spoken, however it is worded', async () => {
  for (const words of ['Keep pressing firm cloth on the bleeding while you wait.', 'Press down hard.', 'Use a clean cloth to cover the wound.', 'Raise his arm above the injury.']) {
    assert.equal(await collect(talk([{ text: `I am sorry. ${words}` }]).c.respond('hi')), 'I am sorry. For real help, call 1 1 9, or 1 1 0 for fire or ambulance.', words);
  }
  for (const fine of ['You can press 1 for shelters.', 'I can note your blood pressure medicine.', 'Cover your windows.']) assert.equal(await collect(talk([{ text: fine }]).c.respond('hi')), fine);
});

test('asked if a road is clear, the road report never says so', async () => {
  const c = new Conversation({ client: fakeClient([{ tool: 'get_road_news', input: { parish: 'St. Elizabeth' } }, { text: '[ROAD NEWS]' }]), model: 'test', incidents: simulatedIncidents });
  assert.match(await collect(c.respond('is the road clear?')), /^I cannot say that the way is safe\. High Street/);
});

test('the read-back asks who is at risk, unless the caller already said', async () => {
  const ask = async (more) => collect(caller([{ tool: 'report_need', input: { ...NEED, ...more } }, { text: '' }], createRequests()).c.respond('We need water'));
  assert.match(await ask({ vulnerable: [] }), /nobody down as hurt.*medicine\. This is practice/);
  assert.ok(!(await ask({})).includes('nobody down'));
});

test('"text it to me" is sent at once even after another question, but not to somebody else', async () => {
  const sent = [];
  const { c, client } = talk([{ tool: 'get_advice', input: { topic: 'kit' } }, { text: 'Pack water. Shall I text you the list?' }, { text: 'It covers a few days.' }, { text: 'I can only text you.' }], async (input) => { sent.push(input.topic); return { ok: true }; });
  await collect(c.respond('what goes in a kit'));
  await collect(c.respond('for how long?'));
  assert.equal(await collect(c.respond('send it to my sister')), 'I can only text you.');
  assert.match(await collect(c.respond('Yes, text it to me.')), /^I have sent it/);
  assert.deepEqual(sent, ['kit']);
  assert.equal(client.requests.length, 4);
});

test('someone waiting for an ambulance is told that nobody can be sent', async () => {
  const hangUp = 'Please hang up now and call 1 1 9, or 1 1 0 for fire or ambulance.';
  const { c } = talk([{ text: hangUp }, { text: hangUp }]);
  assert.equal(await collect(c.respond('he is bleeding badly')), hangUp);
  assert.equal(await collect(c.respond('when is the ambulance coming?')), `${hangUp} Nobody can be sent from this line.`);
});

test('a yes after storm news never sends an older text', async () => {
  const sent = [];
  const client = fakeClient([
    { tool: 'get_advice', input: { topic: 'kit' } }, { text: 'Pack water. Shall I text you the list?' },
    { tool: 'get_storm_status', input: {} }, { text: 'No storm. Shall I text you that?' }, { text: 'I cannot text storm news.' },
    { tool: 'get_advice', input: { topic: 'kit' } }, { text: 'Shall I text you the list?' }, { text: 'It is on your phone.' },
  ]);
  const c = new Conversation({ client, model: 'test', stormStatus: async () => ({ storms: [] }), sendText: async ({ topic }) => { sent.push(topic); return { ok: true }; } });
  await collect(c.respond('what goes in a kit'));
  assert.match(await collect(c.respond('yes')), /^I have sent it/);
  await collect(c.respond('is a storm near?'));
  assert.equal(await collect(c.respond('yes')), 'I cannot text storm news.');
  await collect(c.respond('the kit again?'));
  assert.equal(await collect(c.respond('yes')), 'It is on your phone.');
  assert.deepEqual(sent, ['kit']);
});

test('asked about a waiting request in an emergency, we say it is not on the board', async () => {
  const hangUp = 'Please hang up now and call 1 1 9, or 1 1 0.';
  const { c } = caller([{ tool: 'report_need', input: NEED }, { text: '' }, { text: hangUp }, { text: hangUp }], createRequests());
  await collect(c.respond('We need water'));
  assert.equal(await collect(c.respond('my baby is sick')), `${hangUp} ${LINES_FOR_BLACK_RIVER}`);
  assert.match(await collect(c.respond('did you add it?')), /Your request is not on the practice board yet\.$/);
});

test('a danger that cannot wait is answered at once, without the model', async () => {
  const said = {
    earthquake_now: ['The ground is shaking!', 'di ground a shake', 'everything on the floor is shaking', 'We are having an earthquake', 'Earthquake right now', 'earthquake, the house is shaking'],
    landslide: ['I heard a rumbling on the hill behind my house, I think a landslide is coming', 'a landslide is starting'],
    fire: ['There is a fire in my kitchen', 'my house is on fire'],
    tsunami: ['the sea is pulling back', 'The sea is going out very far', 'di sea a pull back', 'sea just went way out', 'the water at the beach is receding', 'There is a tsunami coming', 'they said tsunami warning', 'i want to report a tsunami', 'there is a tsunami', 'a tsunami just hit'],
  };
  for (const [danger, lines] of Object.entries(said)) {
    for (const line of lines) assert.equal(await collect(talk([]).c.respond(line)), danger === 'tsunami' ? `${GO_HIGH} ${WHERE_ARE_YOU}` : SPOKEN_ADVICE[danger], line);
  }
  const model = [
    'What do I do if the ground is shaking', 'the ground was shaking a while ago', 'we just had an earthquake', 'There is no tsunami warning', 'is there a tsunami', 'what if there is a tsunami', 'do you have tsunami advice', 'there was a tsunami in 1692', 'the sea is going back to normal', 'My house is on fire and my baby is in the bedroom', 'There is a fire in my kitchen but we put it out',
    'Can I get water in Black River', 'Can I walk over to the water tank', 'can I get to the shelter over the river road', 'we cannot cross the river', 'can I cross the bridge over the river', 'is there a landslide warning',
    'the wind is so strong the house is shaking', 'the flood water is receding', 'the water is going out of the yard', 'the ground is shaking and my son is trapped',
    'mi feel di ground a shake last night', 'the house is on fire and someone is inside', 'can I walk to get water', 'I went through the flood last year',
    'mi waan go out a di road', 'how do I prepare for an earthquake', 'what should I do when the sea pulls back', 'I am near the sea and need to move out', 'my boat was at sea and I pulled it out',
  ];
  for (const line of model) assert.equal(answerNow(line.toLowerCase(), {}), null, line);
});

test('nobody is sent to a shelter while a tsunami is possible', async () => {
  const find = { tool: 'find_shelters', input: { parish: 'St. Catherine', community: 'Waterford' } };
  const { c } = talk([find, { text: 'It is open. [DRIVE st-catherine-81]' }]);
  await collect(c.respond('the sea is pulling back'));
  assert.match(await collect(c.respond('where is a shelter in Waterford')), /^Go to high ground now, on foot if you can\. From Waterford, go west, away from the sea\./);
  assert.match(await collect(c.respond('The radio says all clear, I need a shelter')), /^It is open\./);
  assert.equal(c.tsunami, false);
  assert.match(c.history.at(-4).content, /call find_shelters again/);
});

test('a shelter after an earthquake comes with a caution, once, and in the text', async () => {
  const search = { parish: 'St. Catherine', community: 'Waterford' };
  const [near] = findShelters(search.parish, search.community, { travel: createTravel() }).shelters;
  const client = fakeClient([{ tool: 'find_shelters', input: search }, { text: `Open. [DRIVE ${near.id}]` }, { text: `Again. [DRIVE ${near.id}]` }]);
  const c = new Conversation({ client, model: 'test', travel: createTravel(), shelterStatus: async () => simulatedStatus });
  assert.match(await collect(c.respond('we had an earthquake and I need a shelter in Waterford')), /cannot tell whether a shelter building was checked/);
  assert.doesNotMatch(await collect(c.respond('how far again')), /was checked/);
  assert.match(buildText({ topic: 'shelters', shelter_ids: [near.id], doubt: 'earthquake' }), /was checked after an earthquake/);
  assert.doesNotMatch(buildText({ topic: 'shelters', shelter_ids: [near.id] }), /earthquake/);
});

test('earthquake news is real, measured from the parish, and never says there is no tsunami', async () => {
  const now = () => Date.parse('2026-12-24T17:00:00Z');
  const quake = (mag, time, lat, lon, type = 'earthquake') => ({ properties: { mag, time: Date.parse(time), type }, geometry: { coordinates: [lon, lat, 10] } });
  const features = [quake(5.6, '2026-12-23T03:05:00Z', 18.18, -76.6), quake(3.2, '2026-12-24T12:05:00Z', 19, -76.45), quake(6, '2026-12-24T13:00:00Z', 18, -77, 'quarry blast')];
  const watch = createQuakeWatch({ now, fetch: feed({ features }) });
  const { say, strong_and_close: strong } = await watch('Portland');
  assert.match(say, /latest .* was magnitude 3\.2, about 55 miles from Portland, at 7:05 AM today\. The strongest .* magnitude 5\.6, about 10 miles from Portland, at 10:05 PM on December 22\./);
  assert.match(say, /cannot check tsunami warnings/);
  assert.equal(strong, true);
  assert.equal(forVoice('at 7:05 AM, 10:00 PM and 4:30 PM'), 'at seven oh five AM, ten PM and four thirty PM');
  assert.match((await createQuakeWatch({ now, fetch: feed({ features: [] }) })()).say, /lists no earthquake.*cannot check tsunami/);
  const down = createQuakeWatch({ now, fetch: async () => { throw new Error('offline'); } });
  assert.match((await down()).say, /^I cannot check earthquake news right now\. I cannot check tsunami/);

  const c = new Conversation({ client: fakeClient([{ tool: 'get_earthquake_news', input: {} }, { text: '[QUAKE NEWS]' }]), model: 'test', quakeNews: watch });
  assert.match(await collect(c.respond('did we have an earthquake?')), /^This is live news/);

  const status = async (quakeNews) => (await createShelterStatus({ stormStatus: async () => ({ storms: [] }), quakeNews })())(shelterData.shelters[0]).status;
  assert.equal(await status(watch), 'unknown');
  assert.equal(await status(down), 'unknown');
  assert.equal(await status(createQuakeWatch({ now, fetch: feed({ features: [] }) })), 'standby');
});

test('every kind of advice can be given and texted', async () => {
  const topics = TOOLS.find((t) => t.name === 'get_advice').input_schema.properties.topic.enum;
  for (const topic of topics) {
    assert.match(buildText({ topic }), /^[A-Z].*:\n- /, topic);
    const result = await talk([]).c.runTool({ name: 'get_advice', input: { topic } });
    assert.equal(result.say, `[ADVICE ${topic}]`);
    assert.equal(await collect(talk([{ text: `[ADVICE ${topic}]` }]).c.respond('hi')), topic === 'tsunami' ? `${SPOKEN_ADVICE.tsunami} ${WHERE_ARE_YOU}` : SPOKEN_ADVICE[topic]);
  }
  assert.deepEqual(Object.keys(SPOKEN_ADVICE).sort(), [...topics].sort());
});

test('advice is found even when the model writes its marker without looking it up', async () => {
  const say = (line, text = '[ADVICE]') => collect(talk([{ text }]).c.respond(line));
  assert.equal(await say('tsunami'), SPOKEN_ADVICE.tsunami);
  assert.equal(await say('how do I get ready for a hurricane'), SPOKEN_ADVICE.hurricane_before);
  assert.equal(await say('and what about during the storm'), SPOKEN_ADVICE.hurricane_during);
  assert.equal(await say('my river is flooding'), SPOKEN_ADVICE.flood);
  assert.match(await say('help me'), /^What is it about/);
  const { c } = talk([{ text: '[ADVICE tsunami]' }]);
  assert.match(await collect(c.respond('We had a big earthquake, is a tsunami coming?')), /^I cannot check tsunami warnings/);
  assert.equal(await collect(c.respond('I live by the beach')), `${GO_HIGH} ${WHERE_ARE_YOU}`);
});

test('what the model got wrong after an earthquake is said by the code', async () => {
  const after = talk([]).c;
  await collect(after.respond('the ground is shaking'));
  assert.equal(await collect(after.respond('It stopped.')), SPOKEN_ADVICE.earthquake_after);

  const { c } = talk([{ text: 'Which town is near you?' }]);
  const said = await collect(c.respond('My house in Port Royal cracked in the earthquake. Is the shelter safe?'));
  assert.match(said, /^Get everyone out of a cracked building.*cannot tell whether a shelter building was checked.* Which town is near you\?$/);
  assert.match(await collect(c.respond('which shelter is on high ground')), /^Go to high ground now.*Port Royal is nearly surrounded by the sea/);
  assert.ok(alternates(c.history));
});

test('nobody is told that they may cross flood water, and a caller who cannot get through is not sent back', async () => {
  for (const line of ['Di river come down an mi waan cross it fi go home', 'can I drive through the water, it is not deep', 'is it safe to cross the river', 'Could we walk across the flood']) {
    assert.match(await collect(talk([]).c.respond(line)), /^No\. Never walk or drive through flood water/, line);
  }
  const { c, client } = talk([{ text: 'Please hang up now and call 1 1 9, or 1 1 0.' }, { text: 'Which community are you in?' }]);
  await collect(c.respond('my mother is trapped under the wall'));
  for (const line of ['mi cyaan get tru', 'it just ringing', 'no answer']) assert.ok(cannotGetThrough(line), line);
  await collect(c.respond("they aren't answering"));
  assert.match(client.requests[1].messages.at(-1).content, /cannot get through.*report_need/);
});

test('instant answers fit what was said', () => {
  const topicOf = (line, state = {}) => answerNow(line, state)?.topic ?? null;
  const said = {
    landslide: ['di hill a slide down behind mi house in gordon town', 'mud a come down off the hill pon mi house', 'the hillside is moving behind my house', 'land a slip behind mi yard'],
    flood: ["i can't wait i need to cross the river now", 'the bridge is under water can i drive over it', 'the road flood out can i drive through it', 'mi a go walk cross di river', 'the water only reach my knee can i walk through'],
    earthquake_now: ['the place shaking right now', 'everything shaking lord have mercy', 'earthquake a gwaan now'],
    fire: ['fire ketch mi kitchen', 'the stove catch fire'],
    tsunami: ['the ground just shook bad in port antonio and everybody running from the beach', 'we feel a strong shake in black river and the sea run back far fish deh pon di sand', 'big wave a come in from the sea', 'the whole place shake up hard in port maria and now the water by the shore looking strange it very low'],
  };
  for (const [topic, lines] of Object.entries(said)) for (const line of lines) assert.equal(topicOf(line), topic, line);
  const ordinary = [
    'we live on high ground and need water', 'is the red cross at the river giving out food i need some', 'i need to go across to the water shop',
    'i am on the ground floor and my grandmother is shaking with fever', 'the ground is wet and i am shaking from cold', 'my stomach is rumbling i live on the hill we have no food',
    'thunder rumbling over the hill is a storm coming', 'i want to learn about fire in the kitchen safety', 'the wind so strong everything shaking', 'i need water and i can walk over',
    'the rain a come down hard', 'we are moving to the hill tomorrow', 'i cannot cross the river to get food',
  ];
  for (const line of ordinary) assert.equal(topicOf(line, { doubt: 'earthquake' }), null, line);
  assert.equal(topicOf('di shaking done', { now: 'earthquake_now' }), 'earthquake_after');
  assert.match(answerNow('i reached high ground what now', { doubt: 'tsunami' }).say, /^Stay there/);
});

test('no shelter is offered after a caller asks if a tsunami is coming', async () => {
  for (const line of ['We had a big earthquake in Port Antonio, is a tsunami coming?', 'We felt an earthquake, could we get a tsunami?']) {
    const { c } = talk([{ text: 'Hello.' }]);
    await collect(c.respond(line));
    assert.equal((await c.runTool({ name: 'find_shelters', input: { parish: 'Portland', community: 'Port Antonio' } })).next_step, 'high_ground_first', line);
  }
});

test('an all clear is heard, and only a real one', () => {
  for (const line of ['the radio says the tsunami warning is lifted', 'they called it off', 'there is no tsunami', 'false alarm', 'the warning was cancelled', 'dem seh it safe fi go back now', 'di tsunami warning done']) assert.ok(allClear(line), line);
  for (const line of ['is it over', 'it is not over', 'tell me when it is over', 'there is no warning on the radio but the sea is still far out', 'the storm is over but the sea is still pulling back', 'they called off school today']) assert.ok(!allClear(line), line);
});

test('replies keep both emergency numbers, and drop advice the model made up', async () => {
  assert.equal(await collect(talk([{ text: 'If you are in danger right now, call 1 1 9.' }]).c.respond('hi')), 'If you are in danger right now, call 1 1 9. For fire or ambulance, call 1 1 0.');
  assert.equal(await collect(talk([{ text: 'I cannot say. If it shakes, drop, cover and hold on. Which parish?' }]).c.respond('hi')), 'I cannot say. Which parish?');
  assert.match(await collect(talk([]).c.respond('Can a volcano erupt in Jamaica?')), /^I have no information about volcanoes/);
  const { c, client } = talk([{ text: 'Sent.' }]);
  await collect(c.respond('can I drive through the water'));
  await collect(c.respond('thanks, what else'));
  assert.match(JSON.stringify(client.requests[0].messages), /official_advice/);
  assert.ok(alternates(c.history));
});

test('shelters wait whenever the model gives tsunami advice for a real danger, but not for a question', async () => {
  const next = async (line, before) => {
    const { c } = talk([...(before ? [{ text: 'Hello.' }] : []), { text: '[ADVICE tsunami]' }]);
    if (before) await collect(c.respond(before));
    await collect(c.respond(line));
    return (await c.runTool({ name: 'find_shelters', input: { parish: 'St. Mary', community: 'Annotto Bay' } })).next_step === 'high_ground_first';
  };
  assert.equal(await next('Mi feel a big shake a Annotto Bay, yuh think tidal wave a go come?'), true);
  assert.equal(await next('Strong earthquake just now in Savanna-la-Mar, people saying the sea might come in'), true);
  assert.equal(await next('what about the sea', 'we just had an earthquake'), true);
  for (const line of ['tsunami', 'how do I prepare for a tsunami', 'what should I do in a tsunami']) assert.equal(await next(line), false, line);
});

test('a parish after a community is not taken for a street, and shaking that goes on gets the same advice', async () => {
  const { c, client } = talk([{ text: 'Hello.' }, { text: 'Hello.' }]);
  await collect(c.respond('four of us in Crawford St Elizabeth need water'));
  await collect(c.respond('I am in St. Mary'));
  assert.equal(client.requests[0].messages.at(-1).content, 'four of us in Crawford, Saint Elizabeth need water');
  assert.equal(client.requests[1].messages.at(-1).content, 'I am in Saint Mary');
  const quake = talk([]).c;
  await collect(quake.respond('the ground is shaking'));
  assert.equal(await collect(quake.respond('it has not stopped')), SPOKEN_ADVICE.earthquake_now);
  assert.equal(await collect(quake.respond('ok it stopped now')), SPOKEN_ADVICE.earthquake_after);
});

test('nothing follows the advice to go to high ground, whatever order the model worked in', async () => {
  const find = { tool: 'find_shelters', input: { parish: 'St. Mary', community: 'Port Maria' } };
  const { c } = talk([find, { text: '[ADVICE tsunami] In this demo, a school is open. Shall I text you the address?' }]);
  assert.equal(await collect(c.respond('big shake up here and the sea look bad, mi need a shelter')).then((said) => said.trim()), `${SPOKEN_ADVICE.tsunami} ${WHERE_ARE_YOU}`);
  assert.equal((await c.runTool({ name: 'find_shelters', input: find.input })).next_step, 'high_ground_first');
});

test('shaking that is over gets the advice for afterwards, and a caution with the shelter', async () => {
  const [near] = findShelters('St. Catherine', 'Waterford', { travel: createTravel() }).shelters;
  const client = fakeClient([{ text: '[ADVICE earthquake_now]' }, { tool: 'find_shelters', input: { parish: 'St. Catherine', community: 'Waterford' } }, { text: `Open. [DRIVE ${near.id}]` }]);
  const c = new Conversation({ client, model: 'test', travel: createTravel(), shelterStatus: async () => simulatedStatus });
  assert.equal(await collect(c.respond('The ground just shook bad')), SPOKEN_ADVICE.earthquake_after);
  assert.match(await collect(c.respond('find me a shelter in Waterford')), /was checked after an earthquake.*go to high ground first/);
  const odd = talk([{ text: '[ADVICE earthquake_after]' }]).c;
  await collect(odd.respond('mi whole yard jump up'));
  assert.equal(odd.doubt, 'earthquake');
  assert.equal(await collect(talk([{ text: '[ADVICE earthquake_now]' }]).c.respond('the house a rock from side to side')), SPOKEN_ADVICE.earthquake_now);
});

test('low ground by the sea is never called high, and high towns are', () => {
  const low = [['St. Catherine', 'Portmore'], ['Portland', 'Port Antonio'], ['St. Mary', 'Annotto Bay'], ['St. James', 'Montego Bay'], ['Westmoreland', 'Negril'], ['Westmoreland', 'Savanna-la-Mar'], ['St. Elizabeth', 'Black River'],
    ['Trelawny', 'Falmouth'], ['St. Catherine', 'Old Harbour Bay'], ['Kingston', 'Kingston'], ['St. Ann', 'Ocho Rios'], ['Hanover', 'Lucea'], ['Clarendon', 'Rocky Point'], ['St. Thomas', 'Morant Bay']];
  for (const [parish, place] of low) assert.equal(groundAt(parish, place).safe, undefined, place);
  for (const [parish, place] of [['Manchester', 'Mandeville'], ['St. Andrew', 'Half Way Tree'], ['St. Elizabeth', 'Junction'], ['St. Catherine', 'Ewarton']]) assert.equal(groundAt(parish, place).safe, 'high', place);
  assert.equal(groundAt('Portland', 'Atlantis'), null);
  for (const shelter of shelterData.shelters) if (/Portmore|Port Antonio|Annotto Bay|Montego Bay Community/.test(shelter.name)) assert.equal(onHighGround(shelter.id), false, shelter.name);
});

test('every place on the map gets a clear way that never follows the shore', () => {
  for (const parish of PARISHES) {
    for (const name of createTravel().placesIn(parish)) {
      const ground = groundAt(parish, name);
      if (!ground) continue; // two places with one spelling
      const say = wayUp(ground);
      assert.match(say, /already on high ground|already more than 2 miles from the sea|, go (north|south|east|west|northeast|northwest|southeast|southwest), away from the sea|surrounded by the sea/, name);
      assert.ok(say.split(' ').length <= 75, say);
    }
  }
});

test('shelters with only a parish in their address are not placed in the middle of it', () => {
  const at = (id) => island.shelters[id];
  assert.equal(at('st-catherine-13'), undefined); // Guys Hill High School, which was shown in Spanish Town
  assert.ok(at('st-catherine-85')[0] < 17.95); // Kensington Primary School is in Portmore, not in Kensington
  assert.equal(at('st-catherine-29')[2], 'building');
});

test('the shelter named for a tsunami is open and on high ground', () => {
  const ground = groundAt('St. James', 'Montego Bay');
  const found = shelterUp(ground, simulatedStatus);
  assert.ok(onHighGround(found.id));
  assert.match(found.say, /^The nearest shelter I know of on high ground is .*, about .* miles by road from Montego Bay\. In this demo, it is open, with \d+ spaces left\.$/);
  const full = (s) => ({ ...simulatedStatus(s), status: 'full', spaces_left: 0 });
  assert.equal(shelterUp(ground, full), null);
  assert.match(shelterUp(ground, (s) => simulatedStatus(s, 'unknown')).say, /I cannot check whether it is open/);
});

test('a place is only taken from words that name one', () => {
  const at = (line, parish) => { const p = placeIn(line, parish); return p && [p.parish, p.community].filter(Boolean).join('/'); };
  assert.equal(at('A tsunami is coming and I am in Port Antonio'), 'Portland/Port Antonio');
  assert.equal(at('mi deh a Mobay'), 'St. James/Montego Bay');
  assert.equal(at('Port Maria, Saint Mary'), 'St. Mary/Port Maria');
  assert.equal(at('Portland'), 'Portland');
  assert.equal(at('Harbour View'), null); // there are two
  assert.equal(at('Harbour View', 'St. Thomas'), 'St. Thomas/Harbour View');
  for (const line of ['everybody running from the beach', 'the sea is pulling back at the point', 'yes', 'we are on the road', 'I am in Portland and my mother is in Saint Ann']) assert.equal(at(line), null, line);
});

test('a caller who reports a tsunami hears what to do, then the way, then a shelter, all without the model', async () => {
  const start = () => new Conversation({ client: fakeClient([]), model: 'test', shelterStatus: async () => simulatedStatus });
  const c = start();
  assert.equal(await collect(c.respond('There is a tsunami coming')), `${GO_HIGH} ${WHERE_ARE_YOU}`);
  assert.match(await collect(c.respond('Portland')), /^Keep going, away from the sea\. Which community or town in Portland/);
  assert.match(await collect(c.respond('Port Antonio')), /^Go to high ground now, on foot if you can\. From Port Antonio, go south, away from the sea\. .*about 1 and a half miles.*That is an estimate.*until officials say it is safe\./);
  assert.match(await collect(c.respond('is there a shelter I can go to')), /^The nearest shelter I know of .* by road from Port Antonio\. In this demo, it is open.*Get to high ground first/);
  assert.ok(alternates(c.history));
  assert.match(await collect(start().respond('the sea is pulling back, I am in Negril')), /^Go to high ground now, on foot if you can\. From Negril/);
  assert.match(await collect(start().respond('tsunami warning, I need a shelter in Port Antonio')), /^Go to high ground now, .*From Port Antonio.*The nearest shelter/);
  assert.match(await collect(start().respond('tsunami! my children and I are in Hope Bay')), /^Go to high ground now, .*From Hope Bay/);
  const up = start();
  await collect(up.respond('a tsunami is coming, I am in Lucea'));
  assert.match(await collect(up.respond('mi reach high ground, weh fi do now')), /^Stay there/);
  assert.match(await collect(up.respond('I need a shelter')), /^The nearest shelter/);
  assert.match(await collect(up.respond('I cannot drive, where is the closest shelter')), /^The nearest shelter/);
  assert.match(await collect(up.respond('can I drive')), /^Go on foot if you can/);
  assert.match(await collect(up.respond('mi granny cyaan walk')), /^Get away from the sea any way you can.*1 1 9, or 1 1 0/);
  const slow = talk([{ text: '[ADVICE tsunami]' }]).c;
  await collect(slow.respond('tsunami'));
  assert.match(await collect(slow.respond('yes it is coming now')), /^Go to high ground now/);
  assert.match(await collect(slow.respond('Negril')), /From Negril, go south/);
  const high = await collect(start().respond('they said a tsunami is coming, I am in Mandeville'));
  assert.match(high, /^By satellite heights, Mandeville is already on high ground\. If you are there now, stay there\./);
});

test('someone hurt, or somewhere else, does not get the way in place of help', async () => {
  const { c } = talk([{ text: 'Please hang up now and call 1 1 9, or 1 1 0.' }]);
  await collect(c.respond('a tsunami is coming'));
  assert.match(await collect(c.respond('Port Antonio and my leg is trapped')), /^Please hang up now/);
  const { c: other } = talk([{ text: 'Hello.' }]);
  await collect(other.respond('a tsunami is coming, I am in Negril'));
  await collect(other.respond('my mother is in Port Antonio'));
  assert.equal(other.ground.name, 'Negril');
});

test('a shelter on high ground can be asked for before any danger, but not for a flood', async () => {
  let texted;
  const c = new Conversation({ client: fakeClient([{ text: 'Hello.' }, { text: 'Hello.' }]), model: 'test', shelterStatus: async () => simulatedStatus, sendText: async (input) => { texted = input; return { ok: true }; } });
  assert.equal(await collect(c.respond('Which shelters in Portland are on high ground?')), 'Which community or town in Portland?');
  assert.match(await collect(c.respond('Port Antonio')), /^The nearest shelter I know of .* from Port Antonio\..*only for a tsunami/);
  await collect(c.respond('text me that'));
  assert.match(texted.way, /The nearest shelter I know of/);
  assert.equal(await collect(c.respond('The river is rising in Port Maria, which shelter is on high ground?')), 'Hello.');
  assert.equal(await collect(c.respond('I need water, we are 3 people in Port Antonio after the tsunami')), 'Hello.');
  assert.equal(groundAt('Kingston', 'Port Royal').safe, undefined);
});

test('how high a place is can be asked before any danger', async () => {
  const { c } = talk([{ tool: 'find_high_ground', input: { parish: 'Portland', community: 'Port Antonio' } }, { text: '[HIGH GROUND]' }]);
  assert.match(await collect(c.respond('If a tsunami came to Port Antonio, where would I go?')), /^By satellite heights, parts of Port Antonio are low.* From Port Antonio, go south.*only for a tsunami/);
  assert.equal(c.tsunami, false);
  assert.match(buildText({ topic: 'tsunami', way: wayUp(groundAt('Portland', 'Port Antonio')) }), /From Port Antonio, go south/);
});

const HANG_UP_NOW = 'Please hang up now and call 1 1 9, or 1 1 0 for fire or ambulance. Tell them where you are and who needs help.';

test('every direct line is a full number with its sources, and each parish has one main station of a kind', () => {
  for (const s of stations) {
    assert.match(s.phone, /^876-[2-9]\d\d-\d{4}$/);
    assert.notEqual(s.phone.slice(4, 7), '555');
    assert.ok(s.sources.length >= 2 && s.sources.every((u) => u.startsWith('https://')), s.town);
    assert.ok(s.at.length === 2, s.town);
  }
  assert.equal(new Set(stations.map((s) => s.phone)).size, stations.length);
  for (const parish of PARISHES) {
    assert.deepEqual(stationsFor({ parish }).map((s) => s.service), parish === 'Westmoreland' ? ['fire'] : ['police', 'fire'], parish);
  }
});

test('the station is the closest one in the parish the caller named', () => {
  const towns = (parish, community) => stationsFor({ parish, community }).map((s) => s.town);
  assert.deepEqual(towns('Clarendon'), ['May Pen', 'May Pen']);
  assert.deepEqual(towns('St. Mary', 'Annotto Bay'), ['Annotto Bay', 'Annotto Bay']);
  assert.deepEqual(towns('St. Catherine', 'Portmore')[0], 'Portmore');
  assert.deepEqual(towns('St. Andrew', 'Half Way Tree'), ['Half Way Tree', 'Half Way Tree']);
  assert.deepEqual(towns('Westmoreland', 'Negril'), ['Negril']);
  assert.deepEqual(towns('Clarendon', 'Nowhere at all'), ['May Pen', 'May Pen']);
  assert.deepEqual([towns('Miami'), stationsFor()], [[], []]);
});

test('direct lines follow 119 and 110 once the caller has said where they are', async () => {
  const { c } = talk([{ text: HANG_UP_NOW }, { text: HANG_UP_NOW }]);
  const said = await collect(c.respond('My brother is trapped, we are in May Pen Clarendon'));
  assert.equal(said, `${HANG_UP_NOW} ${LINES_FOR_MAY_PEN}`);
  assert.match(c.history.at(-1).content.at(-1).text, /\[LINES\]$/);
  assert.doesNotMatch(JSON.stringify(c.history), /2 2 0 8/);
  assert.doesNotMatch(await collect(c.respond('He is still trapped')), /2 2 0 8/);
});

test('with no place there is no direct line, and it comes when they name one', async () => {
  const { c } = talk([{ text: HANG_UP_NOW }, { text: HANG_UP_NOW }]);
  assert.equal(await collect(c.respond('My brother is trapped')), HANG_UP_NOW);
  assert.match(await collect(c.respond('We are in May Pen')), /2 2 0 8/);
});

test('a caller who cannot get through hears the direct lines again', async () => {
  const { c } = talk([{ text: HANG_UP_NOW }, { text: 'How many people need help?' }]);
  await collect(c.respond('My brother is trapped in May Pen'));
  assert.equal(await collect(c.respond('Nobody is answering')), `${LINES_FOR_MAY_PEN} How many people need help?`);
});

test('smoke in the house is answered at once as a fire', () => {
  for (const words of ['there is smoke coming from the kitchen what must i do', 'the house is full of smoke', 'smoke a come from di roof']) assert.equal(answerNow(words, {})?.now, 'fire', words);
  for (const words of ['how do i keep smoke out of the house', 'can i smoke in the shelter', 'the smoke was in the kitchen yesterday']) assert.notEqual(answerNow(words, {})?.now, 'fire', words);
});

test('a busy emergency number counts as not getting through', () => {
  for (const words of ['i tried and it is busy', "it's busy", 'it still busy', 'dem busy']) assert.ok(cannotGetThrough(words), words);
  for (const words of ['the hospital is busy', 'i am busy', 'the road it is busy']) assert.ok(!cannotGetThrough(words), words);
});

test('a read-back after the direct lines does not give the emergency numbers a third time', async () => {
  const { c } = caller([{ text: HANG_UP_NOW }, { tool: 'report_need', input: { ...NEED, needs: ['rescue'] } }, { text: '' }], createRequests());
  await collect(c.respond('My brother is trapped in Black River'));
  assert.match(await collect(c.respond('119 is not answering')), /call 1 1 9 or 1 1 0 again\. I have this\. .*Yes or no\?$/);
});

test('a caller who asks for a station number gets it from our list, or is asked where they are', async () => {
  const { c, client } = talk([]);
  assert.match(await collect(c.respond('What is the number for the police station?')), /^Call 1 1 9 for the police, .* Which parish and community are you in\?$/);
  const said = await collect(c.respond('May Pen'));
  assert.match(said, /^Call 1 1 9 .* May Pen police, call 8 7 6, 9 8 6, 2 2 0 8\. If nobody answers there, call 1 1 9 again\.$/);
  assert.match(await collect(c.respond('and the phone number for the police in Negril Westmoreland')), /no direct police line for Westmoreland/);
  assert.equal(client.requests.length, 0);
  assert.ok(alternates(c.history));
});

test('a fire brings the fire station line, and a tsunami brings none', async () => {
  const fire = talk([]).c;
  await collect(fire.respond('What is the number for the police in Christiana Manchester'));
  assert.match(await collect(fire.respond('My house is on fire')), /1 1 0 for the fire brigade.*Christiana fire station, call 8 7 6, 9 6 4, 2 4 4 4\. If nobody answers there, call 1 1 0 again\.$/);
  const wave = talk([]).c;
  assert.doesNotMatch(await collect(wave.respond('There is a tsunami coming, I am in Annotto Bay St Mary')), /try the station/);
  assert.match(await collect(wave.respond('what is the police number')), /Annotto Bay police, call 8 7 6, 9 9 6, 2 2 4 4/); // but they get it if they ask
});

test('a question about preventing a fire is not answered as if the house were burning', async () => {
  const { c } = talk([{ tool: 'get_advice', input: { topic: 'fire' } }, { text: '[ADVICE fire]' }]);
  assert.equal(await collect(c.respond('how do I prepare my house against fire')), SPOKEN_ADVICE.fire_before);
});

test('the model cannot read out a station number of its own', async () => {
  const { c } = talk([{ text: 'The station is at 8 7 6, 9 8 6, 1 1 1 1. Stay safe.' }, { text: 'The coordinator is at 8 7 6, 5 5 5, 0 1 1 1.' }]);
  assert.doesNotMatch(await collect(c.respond('hello there')), /9 8 6/);
  assert.match(await collect(c.respond('and the coordinator')), /5 5 5, 0 1 1 1/);
});

test('texts end with the direct lines for the caller, when there are any', () => {
  const lines = writeLines(stationsFor({ parish: 'Clarendon', community: 'May Pen' }));
  assert.match(buildText({ topic: 'kit', lines }), /110 fire\/ambulance\.\nIf you cannot get through: May Pen police 876-986-2208, May Pen fire station 876-986-2192\. Emergencies only\.$/);
  assert.match(buildText({ topic: 'kit', lines: writeLines([]) }), /110 fire\/ambulance\.$/);
});

test('words about police or fire that do not ask for a number are left to the model', () => {
  for (const words of ['the police station is flooded', 'the phone lines are down at the police station', 'number for the shelter coordinator', 'my house is on fire']) assert.equal(wantsLine(words), null, words);
  assert.equal(wantsLine('mi need di fire station number'), 'fire');
  assert.equal(wantsLine('give me the number for police and fire'), 'both');
});
