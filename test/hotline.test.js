import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import twilio from 'twilio';
import WebSocket from 'ws';
import { Conversation, FALLBACK } from '../src/agent.js';
import { findShelters, matchParish, shelterData } from '../src/data.js';
import { createHotline } from '../src/server.js';
import { buildText, createTexter } from '../src/sms.js';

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

test('shelter search flags sample data and unknown parishes', () => {
  const found = findShelters('St Elizabeth', 'example bay');
  assert.deepEqual(found.shelters.map((s) => s.id), ['sample-2']);
  assert.equal(found.is_sample_data, true);
  assert.equal(findShelters('Miami').error, 'unknown_parish');
  assert.equal(findShelters('Portland').shelters.length, 0);
});

test('texts come from our records and mark sample data', () => {
  const body = buildText({ topic: 'shelters', shelter_ids: ['sample-1', 'invented'] });
  assert.match(body, /TEST ONLY/);
  assert.match(body, /1 Example Road/);
  assert.equal(buildText({ topic: 'shelters', shelter_ids: ['invented'] }), null);
  assert.doesNotMatch(buildText({ topic: 'shelters', shelter_ids: ['sample-1'] }, { ...shelterData, sample: false }), /TEST ONLY/);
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
    { text: 'One moment.', tool: 'find_shelters', input: { parish: 'St. Elizabeth' } },
    { text: 'This is a test list.' },
  ]);
  assert.equal(await collect(c.respond('I am in St Bess')), 'One moment. This is a test list.');
  assert.match(client.requests[1].messages.at(-1).content[0].content, /sample-1/);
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
    { text: 'I found two test shelters. Want a text?' },
    { tool: 'text_details', input: { topic: 'shelters', shelter_ids: ['sample-1'] } },
    { text: 'Sent.' },
    { text: 'one two three four five six seven eight nine ten', slow: true },
    { text: 'Go ahead.' },
  );
  const ws = new WebSocket(`ws://localhost:${port}/relay`, { headers: { 'X-Twilio-Signature': sign(`wss://${host}/relay`) } });
  await once(ws, 'open');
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
  assert.match(await ask('St Elizabeth'), /two test shelters/);
  assert.equal(await ask('yes please'), 'Sent.');
  assert.equal(sent[0].to, '+18765550100');
  assert.match(sent[0].body, /Sample Primary School/);

  inbox.length = 0;
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'tell me everything', last: true }));
  await until(() => inbox.length >= 2);
  ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: 'one' }));
  assert.equal(await ask('wait'), 'Go ahead.');
  ws.close();
});
