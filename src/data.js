import { readFileSync } from 'node:fs';

export const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

export const shelterData = load('shelters.json');
export const advice = load('advice.json');
export const demoStatus = load('demo_status.json');

export const PARISHES = [
  'Kingston', 'St. Andrew', 'St. Thomas', 'Portland', 'St. Mary', 'St. Ann', 'Trelawny',
  'St. James', 'Hanover', 'Westmoreland', 'St. Elizabeth', 'Manchester', 'Clarendon', 'St. Catherine',
];

const MAX_RESULTS = 3;
const SHORT_DRIVE_MINUTES = 30;
// What callers call these towns.
const SHORT_NAMES = { sav: 'savannalamar', savlamar: 'savannalamar', mobay: 'montegobay', ochi: 'ochorios', porty: 'portantonio', portie: 'portantonio' };
const bareKey = (s) => String(s ?? '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/\bmount(ain)?\b|\bmtn\b/g, 'mt').replace(/[^a-z0-9]/g, '');
export const placeKey = (s) => SHORT_NAMES[bareKey(s)] ?? bareKey(s);

export const matchParish = (spoken) => PARISHES.find((p) => placeKey(p) === placeKey(spoken).replace(/parish$/, '')) ?? null;

// ODPEM lists Kingston and St. Andrew together.
export const listedAs = (parish) => (['Kingston', 'St. Andrew'].includes(parish) ? 'Kingston & St. Andrew' : parish);

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

// Speech recognition and the list both misspell place names, so allow near misses.
export function nearSpelling(name, wanted) {
  const slack = wanted.length >= 9 ? 2 : 1;
  return wanted.length >= 5 && Math.abs(name.length - wanted.length) <= slack && editDistance(name, wanted) <= slack;
}

const places = (s) => [...(s.serves ?? '').split(/[,/&]| and /), ...(s.location ?? '').split(','), s.name]
  .map((p) => placeKey(p.replace(/\bP\.? ?[OA]\b\.?|\b(proper|district)\b/gi, '')))
  .filter(Boolean);

// "Portmoor" and "Portmore" sound alike, though the spelling is too far apart for nearSpelling.
const sound = (key) => key.replace(/ph/g, 'f').replace(/c(?=[eiy])|z/g, 's').replace(/ck|[cq]/g, 'k').replace(/(?!^)[aeiouhwy]/g, '').replace(/(.)\1+/g, '$1');

/** The one place that sounds like what we heard, or null if there is none or several. For asking, never for assuming. */
export function soundAlike(names, spoken) {
  const wanted = sound(bareKey(spoken));
  if (wanted.length < 3) return null;
  const found = new Map(names.filter((n) => sound(bareKey(n)) === wanted).map((n) => [bareKey(n), n]));
  return found.size === 1 ? [...found.values()][0] : null;
}

// 0 is the best match.
function score(shelter, wanted) {
  const names = places(shelter);
  if (names.includes(wanted)) return 0;
  if (wanted.length >= 4 && names.some((n) => n.includes(wanted))) return 1;
  if (names.some((n) => nearSpelling(n, wanted))) return 2;
  return null;
}

function search(shelters, community) {
  const wanted = placeKey(community);
  if (!wanted) return [];
  const scored = shelters.map((s) => ({ s, rank: score(s, wanted) })).filter((m) => m.rank !== null);
  const best = Math.min(...scored.map((m) => m.rank));
  return scored
    .filter((m) => m.rank === best)
    .sort((a, b) => Boolean(a.s.alternative) - Boolean(b.s.alternative))
    .map((m) => ({ ...m.s, ...(best === 2 && { spelling_differs: true }) }));
}

const TYPE_WORDS = /\b(the|school|primary|infant|junior|high|all[- ]age|academy|community|cent(re|er)|church|and)\b|&/gi;

/** Shelters whose own name matches. "Portsmouth School" finds Portsmouth Primary School, to be checked with the caller. */
function searchNames(shelters, spoken) {
  const wanted = placeKey(spoken);
  const core = placeKey(spoken.replace(TYPE_WORDS, ' '));
  const exact = shelters.filter((s) => wanted.length >= 4 && placeKey(s.name).startsWith(wanted));
  if (exact.length || core.length < 4) return exact;
  return shelters.flatMap((s) => {
    const own = placeKey(s.name.replace(TYPE_WORDS, ' '));
    return own === core || nearSpelling(own, core) ? [{ ...s, spelling_differs: true }] : [];
  });
}

// For when we have no travel times: both shelters serve one of the same communities.
function sharesPlace(shelter, others) {
  const served = (s) => (s.serves ?? '').split(',').map(placeKey).filter(Boolean);
  const wanted = new Set(others.flatMap(served));
  return served(shelter).some((p) => wanted.has(p));
}

const minutesAway = ({ travel }) => (travel?.in_the_same_community ? 0 : travel?.drive_minutes ?? Infinity);
const byDrive = (a, b) => minutesAway(a) - minutesAway(b) || 0; // Infinity - Infinity is NaN

/** Drives from the landmark the caller named, or from their community if the landmark is not on our map. */
export function drivesFrom(travel, parish, startingPoint, community) {
  const tried = [startingPoint, community].filter(Boolean).map((spoken) => travel?.(parish, spoken));
  return tried.find((from) => from?.place) ?? tried[0];
}

const usable = (s) => s.status === 'open' && !s.travel?.no_open_road;

/**
 * Shelters for a community. Without a match we return none, unless travel can show which are a short drive away.
 * With shelterName, it looks up that one shelter instead, and the community is only where the caller is.
 * travel comes from createTravel(...).lookup, and startingPoint is where the caller is, if not simply the community.
 */
export function findShelters(parish, community, { anyMatch = false, startingPoint, shelterName, statusOf, travel, data = shelterData } = {}) {
  const name = matchParish(parish);
  if (!name) return { error: 'unknown_parish', parishes: PARISHES };
  const inParish = data.shelters.filter((s) => s.parish === listedAs(name));
  const base = { parish: name, season: data.season, ...(data.sample && { say_first: 'This is a test, and these shelters are not real.' }), total_in_parish: inParish.length };
  if (!community && !shelterName) return { ...base, shelters: [], next_step: 'ask_for_community' };

  const from = drivesFrom(travel, name, startingPoint, community);
  if (from) base.starting_point = from.place ?? { not_on_our_map: startingPoint || community };
  const describe = (list) => list.map((s) => {
    // The written number is for texts. Here the agent only gets the one to say aloud.
    const { coordinator_phone: _, ...status } = statusOf?.(s) ?? {};
    return { ...s, ...status, ...(from && { travel: from.to(s) }) };
  });

  if (shelterName) {
    const named = searchNames(inParish, shelterName);
    if (!named.length) return { ...base, shelters: [], next_step: 'no_shelter_with_that_name_in_this_parish' };
    return { ...base, shelters: describe(named).slice(0, MAX_RESULTS), total_matches: named.length };
  }

  const near = search(inParish, community);
  const located = Boolean(from?.place);
  if (near.length > MAX_RESULTS && !anyMatch && !(startingPoint && located)) {
    const areas = near.map((s) => (s.serves ?? '').split(',')[0].trim()).filter((a) => a && placeKey(a) !== placeKey(community));
    return { ...base, shelters: [], total_matches: near.length, next_step: 'ask_for_neighbourhood', neighbourhoods: [...new Set(areas)].slice(0, 4) };
  }
  if (near.length) {
    // Shelters that are open and can be reached come first, so another kind is never the only answer.
    const checked = describe(near).sort((a, b) => usable(b) - usable(a) || (b.status === 'open') - (a.status === 'open') || byDrive(a, b));
    const result = { ...base, shelters: checked.slice(0, MAX_RESULTS), total_matches: near.length };
    if (!statusOf || usable(checked[0]) || ['standby', 'unknown'].includes(checked[0].status)) return result;
    const others = describe(inParish.filter((s) => !near.some((n) => n.id === s.id))).filter(usable);
    const reached = others.filter((s) => minutesAway(s) < Infinity).sort(byDrive);
    const unplaced = others.filter((s) => minutesAway(s) === Infinity);
    const linked = unplaced.filter((s) => sharesPlace(s, near)).map((s) => ({ ...s, where: 'serves_some_of_the_same_communities' }));
    const further = unplaced
      .filter((s) => !linked.some((l) => l.id === s.id))
      .map((s) => ({ ...s, where: 'elsewhere_in_the_parish_distance_unknown' }));
    const [best, another] = [...reached, ...linked, ...further];
    const nextStep = checked[0].status === 'open' ? 'none_can_be_reached' : 'none_has_room';
    return { ...result, next_step: nextStep, alternative: best, only_if_they_want_another: another };
  }

  // The list does not name this community, but the map does, so offer what is a short drive away.
  if (located && !from.place.spelling_differs) {
    const close = describe(inParish).filter((s) => s.status !== 'full' && s.status !== 'closed' && minutesAway(s) <= SHORT_DRIVE_MINUTES).sort(byDrive);
    if (close.length) return { ...base, shelters: close.slice(0, MAX_RESULTS), next_step: 'community_not_listed_these_are_a_short_drive_away' };
  }
  const heard = !located && soundAlike([...inParish.flatMap((s) => (s.serves ?? '').split(/[,/&]| and /).map((p) => p.trim())), ...(travel?.placesIn?.(name) ?? [])], community);
  if (heard) return { ...base, shelters: [], next_step: 'check_the_name', did_they_mean: heard };
  const elsewhere = [...new Set(search(data.shelters, community).filter((s) => !s.spelling_differs).map((s) => s.parish))];
  return { ...base, shelters: [], next_step: 'ask_for_nearest_town_or_check_parish', same_name_in_other_parishes: elsewhere };
}
