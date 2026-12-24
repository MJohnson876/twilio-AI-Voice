// Where the high ground is, for a possible tsunami. Worked out ahead of time by scripts/import_heights.py from
// satellite heights and OpenStreetMap roads, so nothing is looked up while a wave may be coming.
import { listedAs, load, matchParish, PARISHES, placeKey, shelterData } from './data.js';
import { findPlace } from './travel.js';

const heights = load('heights.json');
const map = load('map.json');
const METRES_PER_MILE = 1609;
const HIGH_M = 45; // as in scripts/import_heights.py
const LONG_WALK_M = 2000; // more than about 25 minutes

const shelterById = new Map(shelterData.shelters.map((s) => [s.id, s]));

/** Whether the lowest ground around a shelter is high enough, or far enough from the sea. */
export const onHighGround = (id) => Object.hasOwn(heights.shelters_on_high_ground, id);

function distance(m) {
  const halves = Math.max(1, Math.round((m / METRES_PER_MILE) * 2));
  if (m < 500) return 'a few minutes on foot';
  if (halves === 1) return 'about half a mile';
  const whole = Math.floor(halves / 2);
  return `about ${whole}${halves % 2 ? ' and a half' : ''} mile${halves === 2 ? '' : 's'}`;
}

/** What we know of the ground at a place, or null if we do not know the place. */
export function groundAt(parish, spoken) {
  const place = matchParish(parish) && spoken ? findPlace(matchParish(parish), spoken) : null;
  const ground = place && heights.places[listedAs(matchParish(parish))]?.[place.key];
  return ground ? { name: place.name, ...ground } : null;
}

const ESTIMATE = 'That is an estimate, so if you see higher ground closer, go there.';

/** The same for someone who is only asking, starting with how high the place is. */
export const aboutPlace = (ground) => `${ground.safe ? '' : `By satellite heights, parts of ${ground.name} are low and close to the sea. `}${wayUp(ground)}`;

/** The way to high ground, as one or two sentences. */
export function wayUp({ name, safe, inland, way, walk, to, road }) {
  if (safe === 'high') return `By satellite heights, ${name} is already on high ground. If you are there now, stay there.`;
  if (safe) return `On my map, ${name} is already more than 2 miles from the sea. If you are there now, stay there.`;
  if (!inland) return `${name} is nearly surrounded by the sea. Get away from the water, and go to the highest ground you can reach.`;
  if (!way) return `From ${name}, go ${inland}, away from the sea, to the highest ground you can reach.`;
  const what = to === 'high' ? 'nearest high ground I know of' : 'nearest place I know of that is far enough from the sea';
  const where = road ? `, around ${road.replace(/ - /g, ' to ')}` : '';
  const far = walk > LONG_WALK_M ? ' If you cannot get that far, go as high as you can.' : '';
  return `From ${name}, go ${way}, away from the sea. The ${what} is ${distance(walk)}${where}.${far} ${ESTIMATE}`;
}

const STATUS = {
  open: ({ spaces_left: left }) => `it is open, with ${left} spaces left`,
  standby: () => 'it is on standby, and opens only in an emergency',
  unknown: () => 'I cannot check whether it is open',
};

/** The nearest shelter on high ground that is not full or closed, by a way that keeps away from the sea. */
export function shelterUp({ name, shelters = [] }, statusOf) {
  const [found] = shelters
    .map(([id, walk]) => ({ ...shelterById.get(id), walk, state: statusOf?.(shelterById.get(id)) ?? { status: 'unknown' } }))
    .filter(({ state }) => Object.hasOwn(STATUS, state.status) && !(state.status === 'open' && !state.spaces_left));
  if (!found) return null;
  const { state } = found;
  return {
    id: found.id,
    say: `The nearest shelter I know of ${heights.shelters_on_high_ground[found.id] >= HIGH_M ? 'on high ground' : 'far enough from the sea'} is ${found.name}, `
      + `${found.walk < 500 ? `close to the middle of ${name}` : `${distance(found.walk)} by road from ${name}`}. `
      + `${state.simulated ? 'In this demo, ' : ''}${STATUS[state.status](state)}.`.replace(/^[a-z]/, (c) => c.toUpperCase()),
  };
}

const PARISH_KEYS = new Set(PARISHES.map(placeKey));
// Places with names that callers also use as ordinary words.
const ORDINARY = new Set(('area bathroom border canteen cave caves central chapel church cockpit community container content cottage craft crescent downtown faith farm ferry field grocery gutters gym hazard heading '
  + 'library lodge marina marine market mount palm paradise parish plaza point reach reading refuge resource rest retreat ridge road roadside rock school seaside section shop shore spring success sun top total trespass '
  + 'union welcome wholesale beach river hospital police policestation supermarket gasstation').split(' '));
const BEFORE_A_PLACE = /^(in|inna|at|a|from|near|by|around|to|deh|is|of|live|reach|hit)$/;

/** Every parish on the list that has a place with this name. */
const parishesWith = (key) => Object.keys(map.places).filter((p) => Object.hasOwn(map.places[p], key));

/**
 * The parish and place a caller names, without waiting for the model. Only exact names count, and only where the
 * sentence uses them as a place, because a wrong place would send someone the wrong way.
 */
export function placeIn(spoken, knownParish = null) {
  const words = spoken.toLowerCase().replaceAll('’', "'").replace(/[^a-z0-9' -]/g, ' ').split(/\s+/).filter(Boolean);
  const grams = [];
  for (let size = 4; size >= 1; size -= 1) {
    for (let i = 0; i + size <= words.length; i += 1) grams.push({ i, size, key: placeKey(words.slice(i, i + size).join(' ')) });
  }
  const parishes = [...new Set(grams.filter((g) => PARISH_KEYS.has(g.key)).map((g) => matchParish(g.key)))];
  // "Kingston" is a town and a parish, and St. Andrew is listed with it.
  const listed = [...new Set(parishes.map(listedAs))];
  if (listed.length > 1) return null;
  const parish = parishes[0] ?? null;
  const startsParish = (i) => grams.some((g) => g.i === i && PARISH_KEYS.has(g.key));
  const isPlace = ({ i, size, key }) => key.length >= 4 && !ORDINARY.has(key) && !(PARISH_KEYS.has(key) && key !== 'kingston')
    && (i === 0 || BEFORE_A_PLACE.test(words[i - 1]) || startsParish(i + size) || (words[i + size] === 'in' && startsParish(i + size + 1)));
  const inParish = parish ?? knownParish;
  for (const gram of grams) {
    if (!isPlace(gram)) continue;
    const having = parishesWith(gram.key);
    if (inParish && having.includes(listedAs(inParish))) return { parish: inParish, community: map.places[listedAs(inParish)][gram.key][0] };
    if (parish || having.length !== 1 || gram.key.length < 5) continue;
    return { parish: having[0] === listedAs('Kingston') ? 'Kingston' : having[0], community: map.places[having[0]][gram.key][0] };
  }
  return parish ? { parish } : null;
}
