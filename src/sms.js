import { advice, shelterData } from './data.js';

const E164 = /^\+[1-9]\d{7,14}$/;
const MAX_TEXTS_PER_CALL = 3;

// The text is built from our records, never from words the model wrote,
// so a shelter address cannot be misquoted.
const STATUS = {
  open: (s) => `OPEN, ${s.spaces_left} of ${s.capacity} spaces left`,
  full: () => 'FULL',
  closed: () => 'CLOSED',
  standby: () => 'Opens only when a storm is near',
  unknown: () => 'We could not check if it is open. Call the coordinator.',
};

function shelterLines(s, statusOf) {
  const place = [s.name, s.location, s.location?.includes(s.parish) ? null : s.parish].filter(Boolean).join(', ');
  if (!statusOf) return [place];
  const status = statusOf(s);
  return [place, STATUS[status.status](status), `Coordinator: ${status.coordinator_phone}`];
}

export function buildText({ topic, shelter_ids: ids = [] }, { data = shelterData, statusOf } = {}) {
  const lines = [];
  if (topic === 'shelters') {
    const found = data.shelters.filter((s) => ids.includes(s.id)).slice(0, 3);
    if (!found.length) return null;
    if (data.sample) lines.push('TEST ONLY - not real shelters.');
    if (statusOf?.(found[0]).simulated) lines.push('DEMO: shelter status and coordinator numbers are not real.');
    lines.push(...found.flatMap((s) => shelterLines(s, statusOf)));
    lines.push(`Shelters from ODPEM's ${data.season} list.`);
  } else if (['before', 'during', 'after', 'kit'].includes(topic)) {
    lines.push(topic === 'kit' ? 'Hurricane kit:' : `Hurricane advice (${topic}):`);
    lines.push(...advice[topic].map((a) => `- ${a}`));
  } else return null;
  lines.push('Emergency: 119 police, 110 fire/ambulance.');
  return lines.join('\n');
}

export function createTexter({ to, send, shelterStatus }) {
  let sent = 0;
  return async (input) => {
    if (!E164.test(to ?? '')) return { ok: false, reason: 'caller_number_hidden' };
    if (sent >= MAX_TEXTS_PER_CALL) return { ok: false, reason: 'limit_reached' };
    const body = buildText(input, { statusOf: await shelterStatus?.() });
    if (!body) return { ok: false, reason: 'nothing_to_send' };
    sent += 1;
    try {
      await send({ to, body });
      return { ok: true };
    } catch (err) {
      console.error('SMS failed:', err.message);
      return { ok: false, reason: 'send_failed' };
    }
  };
}
