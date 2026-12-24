// Driving times from the caller's community to a shelter, worked out here on OpenStreetMap roads.
// No outside service is called, so it still works if a maps provider is down. There is no live traffic for it to use.
import { listedAs, load, nearSpelling, placeKey } from './data.js';

const map = load('map.json');
const demoRoads = load('demo_roads.json');

const METRES_PER_MILE = 1609;
const OFF_ROAD_METRES_PER_SECOND = 3; // from the middle of a community to the nearest mapped road
const MAX_OFF_ROAD_M = 1500; // further than this, the map does not show a road there
const SAME_PLACE_M = 200; // both are the middle of one community, so a time would mean nothing
const WALK_MILES = 2; // short enough to be worth giving a walking time
const WALK_MPH = 2.5;

const { nodes, edges, names, speeds_kmh: speeds } = map.roads;
const nodeCount = nodes.length / 2;
const position = (n) => [nodes[2 * n] / 1e5, nodes[2 * n + 1] / 1e5];
const FIELDS = 6; // from, to, metres, kind of road, name, one-way

function metres([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  return 6371000 * Math.hypot(x, (lat2 - lat1) * rad);
}

// links[n] lists the stretches that can be driven from junction n, as [stretch, other end].
const links = Array.from({ length: nodeCount }, () => []);
const joinable = new Uint8Array(nodeCount); // not a motorway, which cannot be joined from beside it
for (let e = 0; e < edges.length; e += FIELDS) {
  const [a, b, , kind, , oneWay] = edges.slice(e, e + FIELDS);
  links[a].push([e, b]);
  if (!oneWay) links[b].push([e, a]);
  if (kind !== 0) joinable[a] = joinable[b] = 1;
}

// Junctions by map square. Squares are wider than MAX_OFF_ROAD_M, so the nearest one is always in the 9 around a point.
const SQUARE = 1500; // units of 1e-5 degrees, about 1,600 metres
const squares = new Map();
const squareOf = (units) => Math.floor(units / SQUARE);
for (let n = 0; n < nodeCount; n += 1) {
  if (!joinable[n]) continue;
  const id = `${squareOf(nodes[2 * n])},${squareOf(nodes[2 * n + 1])}`;
  if (!squares.has(id)) squares.set(id, []);
  squares.get(id).push(n);
}

function nearestJunction(at) {
  const [row, column] = at.map((degrees) => squareOf(degrees * 1e5));
  let best = null;
  for (let r = row - 1; r <= row + 1; r += 1) {
    for (let c = column - 1; c <= column + 1; c += 1) {
      for (const n of squares.get(`${r},${c}`) ?? []) {
        const d = metres(at, position(n));
        if (d <= (best?.metres ?? MAX_OFF_ROAD_M)) best = { junction: n, metres: d };
      }
    }
  }
  return best;
}

/** Quickest way from one junction to every other. slowdown(stretch) is 1 for a clear road and Infinity for a closed one. */
function quickestFrom(start, slowdown) {
  const seconds = new Float64Array(nodeCount).fill(Infinity);
  const cameBy = new Int32Array(nodeCount).fill(-1);
  const cameFrom = new Int32Array(nodeCount).fill(-1);
  const heap = [[0, start]];
  seconds[start] = 0;
  while (heap.length) {
    const [time, at] = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child += 1;
        if (heap[child][0] >= last[0]) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    if (time > seconds[at]) continue;
    for (const [e, to] of links[at]) {
      const total = time + (edges[e + 2] / (speeds[edges[e + 3]] / 3.6)) * slowdown(e);
      if (total >= seconds[to]) continue;
      seconds[to] = total;
      cameBy[to] = e;
      cameFrom[to] = at;
      let i = heap.push(null) - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heap[parent][0] <= total) break;
        heap[i] = heap[parent];
        i = parent;
      }
      heap[i] = [total, to];
    }
  }
  return {
    seconds: (to) => seconds[to],
    stretches: (to) => {
      const path = [];
      for (let n = to; cameBy[n] >= 0; n = cameFrom[n]) path.push(cameBy[n]);
      return path.reverse();
    },
  };
}

/** Where a caller is starting from: a community or a landmark in the parish. Null if we cannot tell. */
export function findPlace(parish, spoken) {
  const known = map.places[listedAs(parish)] ?? {};
  const wanted = placeKey(spoken);
  const place = (k, extra) => ({ key: k, name: known[k][0], at: known[k].slice(1), ...extra });
  if (Object.hasOwn(known, wanted)) return place(wanted);
  const close = Object.keys(known).filter((k) => nearSpelling(k, wanted));
  return close.length === 1 ? place(close[0], { spelling_differs: true }) : null;
}

const roundUp = (minutes) => Math.max(5, Math.ceil(minutes / 5) * 5);
const roundMiles = (m) => Math.max(0.5, Math.round((m / METRES_PER_MILE) * 2) / 2);
const summary = ({ road, where, effect, cause }) => ({ road, where, effect, cause });
// Written here, not by the model, so a closure is never left out or made to sound passable.
const sentence = ({ road, where, effect, cause }) => `${road} ${where} is ${effect} because of ${cause}`;

function closedSentence(closures) {
  const names = closures.map((i) => i.road).join(' and ');
  const causes = [...new Set(closures.map((i) => i.cause))].join(' and ');
  return `${names} ${closures.length > 1 ? 'are' : 'is'} closed because of ${causes}`;
}

const UNKNOWN = { known: false, say: 'I cannot estimate the drive to that one.' };

const walkSentence = (name, miles) => (miles <= WALK_MILES
  ? `${name} is about ${roundUp((miles / WALK_MPH) * 60)} minutes on foot. Go only if officials say it is safe.`
  : `${name} is about ${miles} miles away, which is a long way to walk.`);

export const NOT_SAFE = 'I cannot say that the way is safe.';
const NO_REPORT = 'I have no report of a problem on it, but that does not mean it is clear.';
const NO_ROAD_NEWS = 'I cannot check for road closures.';
const everySentence = (problems) => problems.map((i) => `${sentence(i)}.`).join(' ');

const driveSentences = (name, from, minutes, closures, delays) => [
  `${name} is about ${minutes} minutes' drive from ${from}.`,
  closures.length && `${closedSentence(closures)}, so that time is for another way round.`,
  ...delays.map((i) => `${sentence(i)}, and that time allows for it.`),
].filter(Boolean).join(' ');

/**
 * Returns lookup(parish, spoken), which gives { place, to }: where the caller is, and to(shelter), the drive there.
 * incidents is null when there is no source of road news, and the caller must then be told that we cannot check.
 */
export function createTravel({ incidents = null } = {}) {
  const affected = new Map(); // stretch -> incident
  for (const incident of incidents ?? []) {
    const affectedNames = new Set(incident.map_names.map((n) => names.indexOf(n)));
    for (let e = 0; e < edges.length; e += FIELDS) {
      if (affectedNames.has(edges[e + 4]) && metres(position(edges[e]), incident.near) <= incident.within_metres) affected.set(e, incident);
    }
  }
  const slowdown = (e) => {
    const incident = affected.get(e);
    if (!incident) return 1;
    return incident.effect === 'closed' ? Infinity : incident.times_slower;
  };
  const on = (stretches) => [...new Set(stretches.map((e) => affected.get(e)).filter(Boolean))];

  const lookup = (parish, spoken) => {
    const place = findPlace(parish, spoken);
    const start = place && nearestJunction(place.at);
    if (!start) return { place: null, to: () => UNKNOWN };
    const usual = quickestFrom(start.junction, () => 1);
    const today = affected.size ? quickestFrom(start.junction, slowdown) : usual;

    const to = (shelter) => {
      const [lat, lon, how] = map.shelters[shelter.id] ?? [];
      const end = how && nearestJunction([lat, lon]);
      if (!end || usual.seconds(end.junction) === Infinity) return UNKNOWN;
      if (how === 'community' && metres(place.at, [lat, lon]) < SAME_PLACE_M) return { known: true, from: place.name, in_the_same_community: true, say_roads: `${NOT_SAFE} ${incidents ? NO_REPORT : NO_ROAD_NEWS}`, say: `${shelter.name} is in the same community, ${place.name}, so I have no drive time for it.` };
      const base = {
        known: true,
        from: place.name,
        ...(how === 'community' && { position: 'middle_of_the_shelter_community' }),
        road_news: !incidents ? 'cannot_check' : 'simulated',
      };
      const offRoad = start.metres + end.metres;
      const minutes = (route) => (route.seconds(end.junction) + offRoad / OFF_ROAD_METRES_PER_SECOND) / 60;
      const usualWay = usual.stretches(end.junction);
      const closures = on(usualWay).filter((i) => i.effect === 'closed');
      if (today.seconds(end.junction) === Infinity) return { ...base, no_open_road: true, closed_on_the_usual_way: closures.map(summary), say: `${closedSentence(closures)}, and I know of no other way there.` };

      const way = today.stretches(end.junction);
      const problems = [...closures, ...on(way)];
      const miles = roundMiles(way.reduce((sum, e) => sum + edges[e + 2], offRoad));
      const drive = roundUp(minutes(today));
      return {
        ...base,
        say: driveSentences(shelter.name, place.name, drive, closures, on(way)),
        drive_minutes: drive,
        miles,
        say_walk: [walkSentence(shelter.name, miles), everySentence(problems)].filter(Boolean).join(' '),
        say_roads: `${NOT_SAFE} ${everySentence(problems) || (incidents ? NO_REPORT : NO_ROAD_NEWS)}`,
        ...(closures.length && { closed_on_the_usual_way: closures.map(summary), usual_drive_minutes: roundUp(minutes(usual)) }),
        ...(on(way).length && { delays_on_the_way: on(way).map(summary) }),
      };
    };
    const { name, spelling_differs } = place;
    return { place: { name, spelling_differs }, to };
  };
  lookup.placesIn = (parish) => Object.values(map.places[listedAs(parish)] ?? {}).map(([name]) => name);
  return lookup;
}

const CANNOT_CHECK = 'I cannot check for road closures. Please listen to the radio.';

/** What to say about one road, or about every road in a parish, for a caller who asks about roads. */
export function roadNews(incidents, { road, parish } = {}) {
  if (!incidents) return { road_news: 'cannot_check', say: CANNOT_CHECK };
  const wanted = placeKey(road);
  // Many towns have a High Street or a Main Road, so a loose match only counts in the caller's own parish.
  const named = ({ road: name, also_called: others = [], common_name: common, parish: its }) => {
    const here = its === parish;
    return [name, ...others].map(placeKey).some((k) => (wanted.includes(k) && (here || !common)) || (here && wanted.length >= 5 && k.includes(wanted)));
  };
  const found = incidents.filter((i) => (wanted ? named(i) : !parish || i.parish === parish));
  const none = road
    ? `I have no report about ${road}, but that does not mean it is open.`
    : `I have no reports about roads in ${parish || 'Jamaica'}, but that does not mean they are open.`;
  return { road_news: 'simulated', say: found.map((i) => `${sentence(i)}.`).join(' ') || none };
}

export const simulatedIncidents = demoRoads.incidents;
