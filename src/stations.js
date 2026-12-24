// Direct lines for police and fire stations, to try when 119 or 110 cannot be reached. These are REAL numbers, so
// each one has its sources in data/stations.json, and code says them, never the model.
import { listedAs, load, matchParish } from './data.js';
import { miles } from './storms.js';
import { findPlace } from './travel.js';

export const { stations } = load('stations.json');

// "876-986-2208" becomes "8 7 6, 9 8 6, 2 2 0 8".
const toSay = (phone) => phone.split('-').map((part) => [...part].join(' ')).join(', ');

/**
 * The police and fire stations for a caller, or an empty list. A call does not show where it comes from, so this goes
 * by the parish and community they name: the closest station we have in that parish, or its main one.
 */
export function stationsFor({ parish, community } = {}, service) {
  const name = matchParish(parish);
  if (!name) return [];
  const at = community && findPlace(name, community)?.at;
  return ['police', 'fire'].filter((s) => !service || s === service).flatMap((wanted) => {
    const own = stations.filter((s) => s.service === wanted && s.parish === listedAs(name));
    const best = at ? own.sort((a, b) => miles(at, a.at) - miles(at, b.at))[0] : own.find((s) => s.main);
    return best ? [best] : [];
  });
}

const called = ({ service, town }) => (service === 'police' ? `${town} police` : `${town} fire station`);

/** The lines as spoken, always after 119 and 110. */
export function sayLines(found) {
  if (!found.length) return '';
  const lines = found.map((s) => `For ${called(s)}, call ${toSay(s.phone)}.`).join(' ');
  const emergency = found.length > 1 ? '1 1 9 or 1 1 0' : found[0].service === 'police' ? '1 1 9' : '1 1 0';
  return `If you cannot get through, try the station. ${lines} If nobody answers there, call ${emergency} again.`;
}

/** The same for a text. */
export const writeLines = (found) => (found.length
  ? `If you cannot get through: ${found.map((s) => `${called(s)} ${s.phone}`).join(', ')}. Emergencies only.`
  : '');

const SERVICE = String.raw`(police|fire (station|brigade|department|service)|firemen)`;
const NUMBER = String.raw`(numbers?|telephone|phone number|direct line|contact)`;
const BETWEEN = String.raw`( \w+){0,4} `;
const ASKS = new RegExp(String.raw`\b${NUMBER}${BETWEEN}${SERVICE}\b|\b${SERVICE}${BETWEEN.replace('4', '2')}${NUMBER}\b|\bhow (do|can|could|to|mi|fi)\b( \w+){0,2} (call|reach|contact|phone|ring)\b( \w+){0,2} ${SERVICE}\b`);
const NOT_ASKING = /\b(shelters?|coordinators?|request|called|busy|down|engaged)\b|\bon fire\b/;

/** Which direct line a caller asks for: police, fire, both, or null. */
export function wantsLine(words) {
  if (!ASKS.test(words) || NOT_ASKING.test(words)) return null;
  const police = /\bpolice\b/.test(words);
  const fire = /\bfire/.test(words);
  return police === fire ? 'both' : police ? 'police' : 'fire';
}
