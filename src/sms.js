import { advice, shelterData } from './data.js';
import { SHELTER_CAUTIONS } from './hazards.js';

export const E164 = /^\+[1-9]\d{7,14}$/;
const MAX_TEXTS_PER_CALL = 3;

// The text is built from our records, never from words the model wrote,
// so a shelter address cannot be misquoted.
const STATUS = {
  open: (s) => `OPEN, ${s.spaces_left} of ${s.capacity} spaces left`,
  full: () => 'FULL',
  closed: () => 'CLOSED',
  standby: () => 'Opens only in an emergency',
  unknown: () => 'We could not check if it is open. Call the coordinator.',
};

const TITLES = {
  hurricane_before: 'Before a hurricane:',
  hurricane_during: 'During a hurricane:',
  hurricane_after: 'After a hurricane:',
  earthquake_before: 'Getting ready for an earthquake:',
  earthquake_now: 'While the ground shakes:',
  earthquake_after: 'After an earthquake:',
  tsunami: 'If a tsunami is possible:',
  flood: 'If it floods:',
  flood_after: 'After a flood:',
  landslide: 'If the land may slide:',
  fire: 'If there is a fire:',
  fire_before: 'Preventing a fire at home:',
  drought: 'Saving water in a drought:',
  kit: 'Emergency kit:',
  water: 'Making water safe:',
  illness: 'Staying well after flooding:',
};

function travelLines(travel) {
  if (!travel?.drive_minutes) return [];
  const closed = (travel.closed_on_the_usual_way ?? []).map((i) => `${i.road} (${i.cause})`);
  return [
    `About ${travel.drive_minutes} min drive from ${travel.from}, ${travel.miles} miles, without traffic`,
    ...(closed.length ? [`${travel.road_news === 'simulated' ? 'DEMO closed' : 'Closed'}: ${closed.join(', ')}`] : []),
  ];
}

function shelterLines(s, statusOf, travelTo) {
  const place = [s.name, s.location, s.location?.includes(s.parish) ? null : s.parish].filter(Boolean).join(', ');
  const travel = travelLines(travelTo?.(s));
  if (!statusOf) return [place, ...travel];
  const status = statusOf(s);
  return [place, STATUS[status.status](status), `Coordinator: ${status.coordinator_phone}`, ...travel];
}

export function buildText({ topic, shelter_ids: ids = [], report, doubt, way, lines: direct }, { data = shelterData, statusOf, travelTo, mapUrl } = {}) {
  const lines = [];
  if (topic === 'shelters') {
    const isOpen = (s) => statusOf?.(s).status === 'open';
    const found = data.shelters.filter((s) => ids.includes(s.id)).slice(0, 3).sort((a, b) => isOpen(b) - isOpen(a));
    if (!found.length) return null;
    if (data.sample) lines.push('TEST ONLY - not real shelters.');
    if (statusOf?.(found[0]).simulated) lines.push('DEMO: shelter status and coordinator numbers are not real.');
    lines.push(...found.flatMap((s) => shelterLines(s, statusOf, travelTo)));
    if (travelTo) lines.push('Check the radio before you leave. Never drive through flood water. Map: OpenStreetMap.');
    if (doubt) lines.push(SHELTER_CAUTIONS[doubt]);
    lines.push(`Shelters from ODPEM's ${data.season} list.`);
  } else if (Object.hasOwn(TITLES, topic)) {
    lines.push(TITLES[topic]);
    lines.push(...advice[topic].map((a) => `- ${a}`));
    if (topic === 'tsunami' && way) lines.push(way);
  } else if (topic === 'damage_map' && report?.found && mapUrl) {
    lines.push(report.say, `Before and after map: ${mapUrl}${report.page && `#${report.page}`}`, 'Hackathon demo. Pictures are from 2025, not a new storm. Check that roads are open before you travel.');
  } else return null;
  lines.push('Emergency: 119 police, 110 fire/ambulance.');
  if (direct) lines.push(direct);
  return lines.join('\n');
}

export function createTexter({ to, send, shelterStatus, mapUrl }) {
  let sent = 0;
  return async (input, travelTo) => {
    if (!E164.test(to ?? '')) return { ok: false, reason: 'caller_number_hidden' };
    if (sent >= MAX_TEXTS_PER_CALL) return { ok: false, reason: 'limit_reached' };
    const body = buildText(input, { statusOf: await shelterStatus?.(), travelTo, mapUrl });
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
